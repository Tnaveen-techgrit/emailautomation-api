import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as nodemailer from 'nodemailer';
import { EmailLog } from './entities/email-log.entity';
import { SystemSetting } from './entities/system-setting.entity';

interface SendEmailOptions {
  to: string;
  subject: string;
  htmlContent: string;
  type: 'birthday' | 'anniversary';
  employeeId: number;
  attachments?: any[];
}

@Injectable()
export class EmailService {
  constructor(
    @InjectRepository(EmailLog)
    private emailLogRepo: Repository<EmailLog>,
    @InjectRepository(SystemSetting)
    private settingsRepo: Repository<SystemSetting>,
  ) {}

  private async getSetting(key: string, defaultValue: string): Promise<string> {
    const setting = await this.settingsRepo.findOneBy({ key });
    return setting ? setting.value : defaultValue;
  }

  async getAllSettings() {
    const settings = await this.settingsRepo.find();
    const result: Record<string, string> = {
      EMAIL_USER: process.env.EMAIL_USER || '',
      EMAIL_PASSWORD: '', // Hide password
      EMAIL_FROM: process.env.EMAIL_FROM || 'hr@company.com',
    };

    settings.forEach(s => {
      result[s.key] = s.value;
    });

    return result;
  }

  async updateSettings(settings: Record<string, string>) {
    for (const [key, value] of Object.entries(settings)) {
      // Don't overwrite password with empty string if user didn't provide one (due to UI masking)
      if (key === 'EMAIL_PASSWORD' && !value) {
        continue;
      }
      await this.settingsRepo.save({ key, value });
    }
    return { success: true };
  }

  private async createTransporter() {
    const user = await this.getSetting('EMAIL_USER', process.env.EMAIL_USER);
    const pass = await this.getSetting('EMAIL_PASSWORD', process.env.EMAIL_PASSWORD);

    return nodemailer.createTransport({
      service: 'gmail',
      auth: { user, pass },
    });
  }

  async sendEmail(options: SendEmailOptions) {
    try {
      const transporter = await this.createTransporter();
      const from = await this.getSetting('EMAIL_FROM', process.env.EMAIL_FROM || 'hr@company.com');

      await transporter.sendMail({
        from,
        to: options.to,
        subject: options.subject,
        html: options.htmlContent,
        attachments: options.attachments,
      });

      await this.emailLogRepo.save({
        employeeId: options.employeeId,
        recipientEmail: options.to,
        subject: options.subject,
        type: options.type,
        status: 'sent',
      });

      return { success: true, message: 'Email sent successfully' };
    } catch (error) {
      await this.emailLogRepo.save({
        employeeId: options.employeeId,
        recipientEmail: options.to,
        subject: options.subject,
        type: options.type,
        status: 'failed',
        errorMessage: error.message,
      });

      throw new Error(`Failed to send email: ${error.message}`);
    }
  }

  async getEmailLogs(employeeId?: number) {
    if (employeeId) {
      return this.emailLogRepo.findBy({ employeeId });
    }
    return this.emailLogRepo.find();
  }

  async removeMultipleLogs(ids: number[]) {
    return this.emailLogRepo.delete(ids);
  }
}
