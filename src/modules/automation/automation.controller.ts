import { Controller, Get, Post, Body } from '@nestjs/common';
import { AutomationService } from './automation.service';

@Controller('automation')
export class AutomationController {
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
}
