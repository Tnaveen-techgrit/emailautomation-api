import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '@nestjs/config';
import { MicrosoftController } from './microsoft.controller';
import { MicrosoftService } from './microsoft.service';
import { SystemSetting } from '../email/entities/system-setting.entity';
import { EmployeeModule } from '../employee/employee.module';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([SystemSetting]),
    EmployeeModule,
  ],
  controllers: [MicrosoftController],
  providers: [MicrosoftService],
  exports: [MicrosoftService],
})
export class MicrosoftModule {}
