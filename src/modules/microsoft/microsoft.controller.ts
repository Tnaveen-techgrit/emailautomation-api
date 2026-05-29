import { Controller, Get, Post, Query, Res, HttpException, HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { MicrosoftService } from './microsoft.service';
import { EmployeeService } from '../employee/employee.service';

@Controller()
export class MicrosoftController {
  constructor(
    private microsoftService: MicrosoftService,
    private employeeService: EmployeeService,
  ) {}

  /**
   * Returns the Microsoft OAuth2 authorization URL
   */
  @Get('microsoft/auth-url')
  getAuthUrl() {
    const url = this.microsoftService.getAuthUrl();
    return { url };
  }

  /**
   * OAuth2 callback — exchanges code for tokens and redirects back to the app
   */
  @Get('/api/integrations/microsoft/callback')
  async handleCallback(@Query('code') code: string, @Query('error') error: string, @Res() res: Response) {
    if (error) {
      // Redirect back to frontend with error
      return res.redirect(`http://localhost:5173/?ms_error=${encodeURIComponent(error)}`);
    }

    if (!code) {
      return res.redirect(`http://localhost:5173/?ms_error=no_code`);
    }

    const result = await this.microsoftService.handleCallback(code);

    if (result.success) {
      // Redirect back to frontend with success
      return res.redirect(`http://localhost:5173/?ms_connected=true&ms_email=${encodeURIComponent(result.email)}`);
    } else {
      return res.redirect(`http://localhost:5173/?ms_error=${encodeURIComponent(result.error)}`);
    }
  }

  /**
   * Returns the current Microsoft account connection status
   */
  @Get('microsoft/status')
  async getStatus() {
    return this.microsoftService.getConnectionStatus();
  }

  /**
   * Disconnects the Microsoft account
   */
  @Post('microsoft/disconnect')
  async disconnect() {
    return this.microsoftService.disconnect();
  }

  /**
   * Lists Excel files from the connected OneDrive
   */
  @Get('microsoft/files')
  async listFiles() {
    try {
      const files = await this.microsoftService.listExcelFiles();
      return { success: true, files };
    } catch (error) {
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }
  }

  /**
   * Previews the data from a specific OneDrive Excel file without importing
   */
  @Get('microsoft/file-data')
  async getFileData(@Query('fileId') fileId: string) {
    if (!fileId) {
      throw new HttpException('fileId is required', HttpStatus.BAD_REQUEST);
    }

    try {
      const buffer = await this.microsoftService.downloadFileContent(fileId);
      const preview = await this.employeeService.previewExcelBuffer(buffer);
      return { success: true, ...preview };
    } catch (error) {
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }
  }

  /**
   * Imports employee data from a specific OneDrive Excel file
   */
  @Post('microsoft/import')
  async importFile(@Query('fileId') fileId: string) {
    if (!fileId) {
      throw new HttpException('fileId is required', HttpStatus.BAD_REQUEST);
    }

    try {
      const buffer = await this.microsoftService.downloadFileContent(fileId);
      const result = await this.employeeService.processExcelBuffer(buffer);
      return { success: true, ...result };
    } catch (error) {
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }
  }
}
