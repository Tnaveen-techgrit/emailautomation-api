import { Controller, Get, Post, Body } from '@nestjs/common';
import { AutomationService } from './automation.service';
import { Logger } from '@nestjs/common';

@Controller('automation')
export class AutomationController {
  private readonly logger = new Logger(AutomationController.name);
  constructor(private automationService: AutomationService) {}

  @Get('status')
  getStatus() {
    return this.automationService.getAutomationStatus();
  }

  @Post('toggle')
  toggleAutomation(@Body() body: { enabled: boolean }) {
    this.automationService.toggleAutomation(body.enabled);
    return { message: `Automation ${body.enabled ? 'enabled' : 'disabled'}` };
  }

  @Post('trigger')
  triggerNow() {
    return this.automationService.triggerNow();
  }

  @Get('schedule')
  getSchedule() {
    return this.automationService.getSchedule();
  }

  @Post('schedule')
  updateSchedule(@Body() body: { time: string }) {
    return this.automationService.updateSchedule(body.time);
  }

  @Post('sync-onedrive')
  syncOneDrive(@Body() body?: { fileId?: string, fileName?: string }) {
    return this.automationService.syncEmployeeDatesFromOneDrive(body?.fileId, body?.fileName);
  }

  // Temporary debug endpoint to verify backend receives requests
  @Get('debug/ping')
  debugPing() {
    this.logger.log('Received debug ping /automation/debug/ping');
    return { ok: true, time: Date.now() };
  }

  @Get('onedrive')
  getOneDriveLinked() {
    return this.automationService.getLinkedOneDriveFile();
  }

  @Post('unlink-onedrive')
  unlinkOneDrive() {
    return this.automationService.unlinkOneDriveFile();
  }
}
