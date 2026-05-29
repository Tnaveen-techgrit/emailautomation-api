import { Controller, Get, Post, Body, Patch, Param, Delete, UseInterceptors, UploadedFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { EmployeeService } from './employee.service';
import { CreateEmployeeDto, UpdateEmployeeDto } from './dto/employee.dto';
import { diskStorage } from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { extname } from 'path';
import { ModuleRef } from '@nestjs/core';
import { AutomationService } from '../automation/automation.service';
import { MicrosoftService } from '../microsoft/microsoft.service';

@Controller('employees')
export class EmployeeController {
  constructor(
    private employeeService: EmployeeService,
    private moduleRef: ModuleRef,
  ) {}

  @Post('preview-upload')
  @UseInterceptors(FileInterceptor('file'))
  previewUpload(@UploadedFile() file: Express.Multer.File) {
    return this.employeeService.previewExcel(file);
  }

  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  uploadFile(@UploadedFile() file: Express.Multer.File) {
    return this.employeeService.processExcel(file);
  }

  @Post()
  create(@Body() createEmployeeDto: CreateEmployeeDto) {
    return this.employeeService.create(createEmployeeDto);
  }

  @Get()
  findAll() {
    return this.employeeService.findAll();
  }

  @Get('today-events')
  async getTodayEvents() {
    try {
      const automationService = this.moduleRef.get(AutomationService, { strict: false });
      const microsoftService = this.moduleRef.get(MicrosoftService, { strict: false });

      const linkedFile = await automationService.getLinkedOneDriveFile();
      if (linkedFile.linked && linkedFile.fileId) {
        const buffer = await microsoftService.downloadFileContent(linkedFile.fileId);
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

        return this.employeeService.getTodayEvents(mappedEmployees);
      }
    } catch (e) {
      // Fallback silently to DB if anything fails
    }
    return this.employeeService.getTodayEvents();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.employeeService.findOne(+id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateEmployeeDto: UpdateEmployeeDto) {
    return this.employeeService.update(+id, updateEmployeeDto);
  }

  @Post(':id/photo')
  @UseInterceptors(FileInterceptor('file', {
    storage: diskStorage({
      destination: './uploads',
      filename: (req, file, cb) => {
        const randomName = uuidv4();
        cb(null, `${randomName}${extname(file.originalname)}`);
      }
    })
  }))
  async uploadPhoto(@Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    const photoUrl = `http://localhost:3001/uploads/${file.filename}`;
    return this.employeeService.update(+id, { photoUrl });
  }

  @Post('bulk-delete')
  removeMultiple(@Body('ids') ids: number[]) {
    return this.employeeService.removeMultiple(ids);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.employeeService.remove(+id);
  }
}
