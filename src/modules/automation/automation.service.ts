import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CronJob } from 'cron';
import { EmployeeService } from '../employee/employee.service';
import { EmailService } from '../email/email.service';
import { TemplateService } from '../template/template.service';
import { OpenRouterService } from './openrouter.service';
import { MicrosoftService } from '../microsoft/microsoft.service';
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
  private readonly SYNC_JOB_NAME = 'onedrive_excel_sync';

  constructor(
    private employeeService: EmployeeService,
    private emailService: EmailService,
    private templateService: TemplateService,
    private openRouterService: OpenRouterService,
    private microsoftService: MicrosoftService,
    private schedulerRegistry: SchedulerRegistry,
    @InjectRepository(SystemSetting)
    private settingsRepo: Repository<SystemSetting>,
  ) { }

  async onModuleInit() {
    const timeSetting = await this.settingsRepo.findOneBy({ key: 'AUTOMATION_TIME' });
    const time = timeSetting ? timeSetting.value : '21:25'; // Default
    await this.scheduleJob(time);
    await this.scheduleOneDriveSyncJob(time);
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
    await this.scheduleOneDriveSyncJob(time);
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
      let todayEvents = [];
      const linkedFile = await this.getLinkedOneDriveFile();
      if (linkedFile.linked && linkedFile.fileId) {
        this.logger.log(`OneDrive sync: Reading events directly from linked OneDrive file (ID: ${linkedFile.fileId})`);
        try {
          const buffer = await this.microsoftService.downloadFileContent(linkedFile.fileId);
          const preview = await this.employeeService.previewExcelBuffer(buffer);
          const employees = preview.rows.filter(r => r.valid).map(r => ({
            name: r.name,
            email: r.email,
            dob: r.dob,
            doj: r.doj,
            benefitsDate: r.benefitsDate,
            trainingDate: r.trainingDate,
            customEventDate: r.customEventDate,
            customEventName: r.customEventName,
          }));

          const dbEmployees = await this.employeeService.findAll();
          const emailToEmpMap = new Map(dbEmployees.map(e => [e.email, e]));

          const mappedEmployees = employees.map(emp => {
            const dbEmp = emailToEmpMap.get(emp.email);
            return {
              id: dbEmp?.id,
              name: emp.name,
              email: emp.email,
              dob: emp.dob,
              doj: emp.doj,
              benefitsDate: emp.benefitsDate,
              trainingDate: emp.trainingDate,
              customEventDate: emp.customEventDate,
              customEventName: emp.customEventName,
              photoUrl: dbEmp?.photoUrl || null
            };
          });

          todayEvents = await this.employeeService.getTodayEvents(mappedEmployees);
        } catch (onedriveError) {
          this.logger.error('Failed to read events directly from OneDrive, falling back to local DB:', onedriveError);
          todayEvents = await this.employeeService.getTodayEvents();
        }
      } else {
        todayEvents = await this.employeeService.getTodayEvents();
      }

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
      } else if (event.type === 'custom') {
        variables['EVENT_NAME'] = event.eventName || 'Custom Event';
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
              let greetingText = template.greetingTemplate || (
                event.type === 'birthday' ? 'Happy {AGE}{ORDINAL} Birthday!' :
                event.type === 'anniversary' ? 'Happy {YEARS}{ORDINAL} Anniversary!' :
                event.type === 'benefits' ? 'Benefits Reminder!' :
                event.type === 'training' ? 'Training Reminder!' :
                `Special Event: {EVENT_NAME}!`
              );
              
              const gVars = {
                AGE: event.age?.toString() || '',
                YEARS: event.years?.toString() || '',
                ORDINAL: getOrdinal(event.type === 'birthday' ? event.age : event.years),
                EVENT_NAME: event.eventName || ''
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

  private async scheduleOneDriveSyncJob(automationTime?: string) {
    try {
      this.schedulerRegistry.deleteCronJob(this.SYNC_JOB_NAME);
    } catch (e) {
      // Job might not exist
    }

    // Run every 5 days at (automationTime - offsetMinutes). Default offset 10 minutes.
    const offsetMinutes = 10;
    let hours = 0;
    let minutes = 0;

    if (automationTime) {
      const parts = automationTime.split(':');
      hours = parseInt(parts[0], 10) || 0;
      minutes = parseInt(parts[1], 10) || 0;
      let total = hours * 60 + minutes - offsetMinutes;
      if (total < 0) total = 0;
      hours = Math.floor(total / 60);
      minutes = total % 60;
    }

    const syncCronExpression = `0 ${minutes} ${hours} */5 * *`;
    const job = new CronJob(syncCronExpression, () => {
      this.syncEmployeeDatesFromOneDrive();
    });

    this.schedulerRegistry.addCronJob(this.SYNC_JOB_NAME, job);
    job.start();

    this.logger.log(`Scheduled OneDrive sync every 5 days at ${hours.toString().padStart(2,'0')}:${minutes.toString().padStart(2,'0')} (Cron: ${syncCronExpression})`);
  }

  async syncEmployeeDatesFromOneDrive(specificFileId?: string, specificFileName?: string) {
    this.logger.log('Starting OneDrive Excel synchronization...');
    try {
      let fileId = specificFileId;
      let fileName = specificFileName || '';

      if (!fileId) {
        const linkedFileIdSetting = await this.settingsRepo.findOneBy({ key: 'ONEDRIVE_FILE_ID' });
        if (linkedFileIdSetting?.value) {
          fileId = linkedFileIdSetting.value;
          const linkedFileNameSetting = await this.settingsRepo.findOneBy({ key: 'ONEDRIVE_FILE_NAME' });
          fileName = linkedFileNameSetting?.value || 'Linked File';
        }
      }

      let file: any = null;
      if (!fileId) {
        // Do NOT automatically search OneDrive for a file named "employee dates".
        // Require the user to select the file manually via the frontend file picker.
        this.logger.warn('OneDrive sync: No linked OneDrive file configured; prompting user to select a file.');
        return {
          success: false,
          code: 'FILE_NOT_FOUND',
          message: 'No linked OneDrive file configured. Please select a file from OneDrive.'
        };
      } else if (!fileName) {
        fileName = `Linked File (${fileId})`;
      }

      this.logger.log(`OneDrive sync: Syncing with file "${fileName}" (ID: ${fileId})`);

      const buffer = await this.microsoftService.downloadFileContent(fileId);
      
      const result = await this.employeeService.processExcelBuffer(buffer);

      // Save linked file details for future automatic and manual syncs
      await this.settingsRepo.save({ key: 'ONEDRIVE_FILE_ID', value: fileId });
      await this.settingsRepo.save({ key: 'ONEDRIVE_FILE_NAME', value: fileName });

      this.logger.log(`OneDrive sync complete. Added: ${result.added}, Updated: ${result.updated}, Errors: ${result.errors.length}`);
      
      return {
        success: true,
        message: `Successfully synchronized with "${fileName}"`,
        added: result.added,
        updated: result.updated,
        errors: result.errors
      };
    } catch (error: any) {
      this.logger.error('OneDrive Excel synchronization failed:', error?.response?.data || error.message || error);

      // If the linked file was deleted or is not found on OneDrive, clear saved link and prompt user to reselect
      const status = error?.response?.status;
      const msg = error?.response?.data?.error?.message || error?.message || String(error);

      if (status === 404 || /not found|Could not find|No item/i.test(msg) || /Failed to download file/i.test(msg)) {
        try {
          await this.settingsRepo.delete({ key: 'ONEDRIVE_FILE_ID' });
          await this.settingsRepo.delete({ key: 'ONEDRIVE_FILE_NAME' });
          this.logger.log('Cleared saved OneDrive file ID and name because the file was not found');
        } catch (e) {
          this.logger.error('Failed to clear saved OneDrive file settings:', e);
        }

        return {
          success: false,
          code: 'FILE_NOT_FOUND',
          message: 'Previously linked OneDrive file was not found. Please select a new file from OneDrive.',
          added: 0,
          updated: 0,
          errors: [msg]
        };
      }

      return { success: false, message: `Sync failed: ${msg}`, added: 0, updated: 0, errors: [msg] };
    }
  }

  // Returns linked OneDrive file info if present
  async getLinkedOneDriveFile() {
    const linkedFileIdSetting = await this.settingsRepo.findOneBy({ key: 'ONEDRIVE_FILE_ID' });
    const linkedFileNameSetting = await this.settingsRepo.findOneBy({ key: 'ONEDRIVE_FILE_NAME' });
    if (linkedFileIdSetting?.value) {
      return { linked: true, fileId: linkedFileIdSetting.value, fileName: linkedFileNameSetting?.value || null };
    }
    return { linked: false };
  }

  // Unlink the currently saved OneDrive file
  async unlinkOneDriveFile() {
    try {
      await this.settingsRepo.delete({ key: 'ONEDRIVE_FILE_ID' });
      await this.settingsRepo.delete({ key: 'ONEDRIVE_FILE_NAME' });
      this.logger.log('OneDrive linked file cleared via API');
      return { success: true };
    } catch (error) {
      this.logger.error('Failed to unlink OneDrive file:', error);
      return { success: false, error: error?.message || String(error) };
    }
  }
}
