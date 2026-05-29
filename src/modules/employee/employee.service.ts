import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Employee } from './entities/employee.entity';
import { CreateEmployeeDto, UpdateEmployeeDto } from './dto/employee.dto';
import * as XLSX from 'xlsx';

@Injectable()
export class EmployeeService {
  constructor(
    @InjectRepository(Employee)
    private employeeRepo: Repository<Employee>,
  ) {}

  create(createEmployeeDto: CreateEmployeeDto) {
    console.log('Creating employee:', createEmployeeDto);
    try {
      const employee = this.employeeRepo.create(createEmployeeDto);
      return this.employeeRepo.save(employee);
    } catch (error) {
      console.error('Error saving employee:', error);
      throw error;
    }
  }

  findAll() {
    return this.employeeRepo.find();
  }

  findOne(id: number) {
    return this.employeeRepo.findOneBy({ id });
  }

  update(id: number, updateEmployeeDto: UpdateEmployeeDto) {
    return this.employeeRepo.update(id, updateEmployeeDto);
  }

  remove(id: number) {
    return this.employeeRepo.delete(id);
  }

  removeMultiple(ids: number[]) {
    return this.employeeRepo.delete(ids);
  }

  async getTodayEvents() {
    const employees = await this.findAll();
    const today = new Date();
    const todayMD = `${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const events = [];

    for (const emp of employees) {
      // Handle SQLite string dates
      const dob = new Date(emp.dob);
      const doj = new Date(emp.doj);

      const dobMD = `${String(dob.getMonth() + 1).padStart(2, '0')}-${String(dob.getDate()).padStart(2, '0')}`;
      const dojMD = `${String(doj.getMonth() + 1).padStart(2, '0')}-${String(doj.getDate()).padStart(2, '0')}`;

      if (dobMD === todayMD) {
        const age = today.getFullYear() - dob.getFullYear();
        events.push({
          employeeId: emp.id,
          name: emp.name,
          email: emp.email,
          photoUrl: emp.photoUrl,
          type: 'birthday',
          age,
          data: { age },
        });
      }

      if (dojMD === todayMD) {
        const years = today.getFullYear() - doj.getFullYear();
        events.push({
          employeeId: emp.id,
          name: emp.name,
          email: emp.email,
          photoUrl: emp.photoUrl,
          type: 'anniversary',
          years,
          data: { years },
        });
      }
    }

    return events;
  }

  async previewExcel(file: Express.Multer.File) {
    const workbook = XLSX.read(file.buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(sheet);

    const rows = [];
    const errors = [];

    for (let i = 0; i < data.length; i++) {
      const parsed = this.normalizeRow(data[i] as any);
      if (parsed.valid) {
        // Check if employee already exists
        const existing = await this.employeeRepo.findOneBy({ email: parsed.email });
        rows.push({
          rowIndex: i + 1,
          name: parsed.name,
          email: parsed.email,
          dob: this.parseExcelDate(parsed.rawDob).toISOString().split('T')[0],
          doj: this.parseExcelDate(parsed.rawDoj).toISOString().split('T')[0],
          valid: true,
          exists: !!existing,
          action: existing ? 'update' : 'add',
        });
      } else {
        rows.push({
          rowIndex: i + 1,
          name: parsed.name || '',
          email: parsed.email || '',
          dob: '',
          doj: '',
          valid: false,
          error: parsed.error,
          action: 'skip',
        });
        errors.push(parsed.error);
      }
    }

    return {
      totalRows: data.length,
      validRows: rows.filter(r => r.valid).length,
      invalidRows: rows.filter(r => !r.valid).length,
      newEmployees: rows.filter(r => r.action === 'add').length,
      existingEmployees: rows.filter(r => r.action === 'update').length,
      rows,
      errors,
    };
  }

  async previewExcelBuffer(buffer: Buffer) {
    const fakeFile = { buffer } as Express.Multer.File;
    return this.previewExcel(fakeFile);
  }

  async processExcel(file: Express.Multer.File) {
    const workbook = XLSX.read(file.buffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const data = XLSX.utils.sheet_to_json(sheet);

    const results = {
      added: 0,
      updated: 0,
      errors: [],
    };

    for (const rawRow of data as any[]) {
      try {
        const parsed = this.normalizeRow(rawRow);
        
        if (!parsed.valid) {
          results.errors.push(parsed.error);
          continue;
        }

        let employee = await this.employeeRepo.findOneBy({ email: parsed.email });
        
        if (employee) {
          await this.employeeRepo.update(employee.id, { 
            name: parsed.name, 
            dob: this.parseExcelDate(parsed.rawDob), 
            doj: this.parseExcelDate(parsed.rawDoj) 
          });
          results.updated++;
        } else {
          employee = this.employeeRepo.create({ 
            name: parsed.name, 
            email: parsed.email, 
            dob: this.parseExcelDate(parsed.rawDob), 
            doj: this.parseExcelDate(parsed.rawDoj) 
          });
          await this.employeeRepo.save(employee);
          results.added++;
        }
      } catch (error) {
        results.errors.push(`Error processing row: ${error.message}`);
      }
    }

    return results;
  }

  async processExcelBuffer(buffer: Buffer) {
    const fakeFile = { buffer } as Express.Multer.File;
    return this.processExcel(fakeFile);
  }

  private normalizeRow(rawRow: any): { valid: boolean; name?: string; email?: string; rawDob?: any; rawDoj?: any; error?: string } {
    const row: any = {};
    Object.keys(rawRow).forEach(key => {
      const normalizedKey = key.toLowerCase().replace(/[^a-z]/g, '');
      row[normalizedKey] = rawRow[key];
    });

    const name = row.name || row.fullname || row.employeename || row.nameoftheemployee;
    const email = row.email || row.emailid || row.workemail || row.personalemail;
    const dob = row.dob || row.dateofbirth || row.birthday || row.birthdate;
    const doj = row.doj || row.dateofjoining || row.joiningdate || row.hiredate;

    if (!name || !email || !dob || !doj) {
      return {
        valid: false,
        name: name ? String(name).trim() : undefined,
        email: email ? String(email).trim().toLowerCase() : undefined,
        error: `Missing data in row. Required: Name, Email, DOB, DOJ. Found: ${Object.keys(rawRow).join(', ')}`,
      };
    }

    return {
      valid: true,
      name: String(name).trim(),
      email: String(email).trim().toLowerCase(),
      rawDob: dob,
      rawDoj: doj,
    };
  }

  private parseExcelDate(date: any): Date {
    if (typeof date === 'number') {
      // Excel serial date to JS date
      return new Date((date - 25569) * 86400 * 1000);
    }
    return new Date(date);
  }
}
