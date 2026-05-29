import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ConfigModule } from '@nestjs/config';
import { EmployeeModule } from './modules/employee/employee.module';
import { EmailModule } from './modules/email/email.module';
import { TemplateModule } from './modules/template/template.module';
import { AutomationModule } from './modules/automation/automation.module';
import { MicrosoftModule } from './modules/microsoft/microsoft.module';
import { Employee } from './modules/employee/entities/employee.entity';
import { Template } from './modules/template/entities/template.entity';
import { EmailLog } from './modules/email/entities/email-log.entity';
import { SystemSetting } from './modules/email/entities/system-setting.entity';

@Module({
  imports: [
    ConfigModule.forRoot(),
    TypeOrmModule.forRoot({
      type: 'sqlite',
      database: 'hr-automation.db',
      entities: [Employee, Template, EmailLog, SystemSetting],
      synchronize: true,
    }),
    ScheduleModule.forRoot(),
    EmployeeModule,
    EmailModule,
    TemplateModule,
    AutomationModule,
    MicrosoftModule,
  ],
})
export class AppModule {}
