import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CronJob } from 'cron';
import { EmployeeService } from '../employee/employee.service';
import { EmailService } from '../email/email.service';
import { TemplateService } from '../template/template.service';
import { OpenRouterService } from './openrouter.service';
import { SystemSetting } from '../email/entities/system-setting.entity';
import * as path from 'path';
import * as fs from 'fs';

function getOrdinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return s[(v - 20) % 10] || s[v] || s[0];
}

@Injectable()
export class AutomationService implements OnModuleInit {
  private readonly logger = new Logger(AutomationService.name);
  private automationEnabled = true;
  private readonly JOB_NAME = 'daily_email_automation';

  constructor(
    private employeeService: EmployeeService,
    private emailService: EmailService,
    private templateService: TemplateService,
    private openRouterService: OpenRouterService,
    private schedulerRegistry: SchedulerRegistry,
    @InjectRepository(SystemSetting)
    private settingsRepo: Repository<SystemSetting>,
  ) { }

  async onModuleInit() {
    const timeSetting = await this.settingsRepo.findOneBy({ key: 'AUTOMATION_TIME' });
    const time = timeSetting ? timeSetting.value : '21:25'; // Default
    await this.scheduleJob(time);
  }

  private async scheduleJob(time: string) {
    // Delete existing job if it exists
    try {
      this.schedulerRegistry.deleteCronJob(this.JOB_NAME);
    } catch (e) {
      // Job might not exist
    }

    const [hours, minutes] = time.split(':');
    const cronExpression = `0 ${minutes} ${hours} * * *`;

    const job = new CronJob(cronExpression, () => {
      this.handleDailyEmailAutomation();
    });

    this.schedulerRegistry.addCronJob(this.JOB_NAME, job);
    job.start();

    this.logger.log(`Scheduled daily automation at ${time} (Cron: ${cronExpression})`);
  }

  async updateSchedule(time: string) {
    await this.settingsRepo.save({ key: 'AUTOMATION_TIME', value: time });
    await this.scheduleJob(time);
    return { success: true, message: `Automation rescheduled to ${time}` };
  }

  async getSchedule() {
    const setting = await this.settingsRepo.findOneBy({ key: 'AUTOMATION_TIME' });
    return { time: setting ? setting.value : '21:25' };
  }

  async handleDailyEmailAutomation() {
    if (!this.automationEnabled) {
      this.logger.log('Automation is disabled, skipping...');
      return;
    }

    this.logger.log('Starting daily email automation...');

    try {
      const todayEvents = await this.employeeService.getTodayEvents();

      if (todayEvents.length === 0) {
        this.logger.log('No events found for today');
        return;
      }

      this.logger.log(`Found ${todayEvents.length} events for today`);

      for (const event of todayEvents) {
        await this.processEvent(event);
      }

      this.logger.log('Daily email automation completed successfully');
    } catch (error) {
      this.logger.error('Error in daily email automation:', error);
    }
  }

  private async processEvent(event: any) {
    try {
      const template = await this.templateService.findByType(event.type);

      if (!template) {
        this.logger.error(`No template found for type: ${event.type}`);
        return;
      }

      const variables: Record<string, string> = {
        NAME: event.name,
      };

      if (event.type === 'birthday') {
        variables['AGE'] = event.age.toString();
      } else if (event.type === 'anniversary') {
        variables['YEARS'] = event.years.toString();
      }

      const renderedHtml = this.templateService.renderTemplate(template, variables);
      const subject = template.subject.replace(/{(\w+)}/g, (_, key) => variables[key] || '');

      let attachments = [];
      let finalHtmlContent = renderedHtml;

      if (template.imageUrl && event.photoUrl) {
        try {
          // Robust path resolution
          const templateFilename = template.imageUrl.split('/').pop();
          const photoFilename = event.photoUrl.split('/').pop();
          
          if (templateFilename && photoFilename) {
            const templatePath = path.join(process.cwd(), 'uploads', templateFilename);
            const photoPath = path.join(process.cwd(), 'uploads', photoFilename);

            if (fs.existsSync(templatePath) && fs.existsSync(photoPath)) {
              // Prepare greeting text
              let greetingText = template.greetingTemplate || (event.type === 'birthday' 
                ? 'Happy {AGE}{ORDINAL} Birthday!' 
                : 'Happy {YEARS}{ORDINAL} Anniversary!');
              
              const gVars = {
                AGE: event.age?.toString() || '',
                YEARS: event.years?.toString() || '',
                ORDINAL: getOrdinal(event.type === 'birthday' ? event.age : event.years)
              };

              Object.entries(gVars).forEach(([key, val]) => {
                greetingText = greetingText.replace(new RegExp(`\\{${key}\\}`, 'g'), val || '');
              });

              // Generate image using OpenRouter (now using Sharp for precise merging)
              const composedBuffer = await this.openRouterService.generateGreetingCard(
                templatePath,
                photoPath,
                event.name,
                greetingText,
                template.imageConfig,
                template.nameConfig,
                template.greetingConfig
              );

              attachments.push({
                filename: 'greeting-card.png',
                content: composedBuffer,
                cid: 'card-image'
              });

              // Simplified email content focused on the card
              finalHtmlContent = `
                <div style="font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; text-align: center; background-color: #f9fafb; padding: 40px 20px;">
                  <div style="max-width: 650px; margin: 0 auto; background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -1px rgba(0, 0, 0, 0.06);">
                    <img src="cid:card-image" alt="Special Greeting for ${event.name}" style="width: 100%; height: auto; display: block;" />
                    <div style="padding: 32px; color: #374151; line-height: 1.6; font-size: 16px;">
                      ${renderedHtml}
                    </div>
                  </div>
                  <div style="margin-top: 24px; color: #6b7280; font-size: 14px;">
                    Sent with excellence by the <strong>HR Team</strong>
                  </div>
                </div>
              `;
            }
          }
        } catch (err) {
          this.logger.error('Failed to generate greeting card image:', err);
          // Fallback to text-only email if image generation fails
        }
      }

      // Get broadcast email if configured
      const broadcastEmail = await this.settingsRepo.findOneBy({ key: 'BROADCAST_EMAIL' });
      const recipients = [event.email];
      if (broadcastEmail?.value) {
        recipients.push(broadcastEmail.value);
      }

      await this.emailService.sendEmail({
        to: recipients.join(', '),
        subject,
        htmlContent: finalHtmlContent,
        type: event.type,
        employeeId: event.employeeId,
        attachments: attachments.length > 0 ? attachments : undefined,
      });

      this.logger.log(`Email sent to ${event.email} for ${event.type}`);
    } catch (error) {
      this.logger.error(`Error processing event for ${event.email}:`, error);
    }
  }

  toggleAutomation(enabled: boolean) {
    this.automationEnabled = enabled;
    this.logger.log(`Automation ${enabled ? 'enabled' : 'disabled'}`);
  }

  getAutomationStatus() {
    return { enabled: this.automationEnabled };
  }

  async triggerNow() {
    this.logger.log('Manual trigger started');
    await this.handleDailyEmailAutomation();
    return { success: true, message: 'Automation triggered successfully' };
  }
}
