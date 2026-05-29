import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SystemSetting } from '../email/entities/system-setting.entity';
import axios from 'axios';

@Injectable()
export class MicrosoftService {
  private readonly logger = new Logger(MicrosoftService.name);

  private readonly GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
  private readonly SCOPES = [
    'openid',
    'profile',
    'email',
    'offline_access',
    'Files.Read',
    'User.Read',
  ];

  constructor(
    private configService: ConfigService,
    @InjectRepository(SystemSetting)
    private settingsRepo: Repository<SystemSetting>,
  ) {}

  // ── Token Persistence ──────────────────────────────────────────

  private async getSetting(key: string): Promise<string | null> {
    const setting = await this.settingsRepo.findOneBy({ key });
    return setting ? setting.value : null;
  }

  private async setSetting(key: string, value: string): Promise<void> {
    await this.settingsRepo.save({ key, value });
  }

  private async deleteSetting(key: string): Promise<void> {
    await this.settingsRepo.delete({ key });
  }

  // ── OAuth2 Helpers ─────────────────────────────────────────────

  private get authority(): string {
    const tenant = (
      this.configService.get<string>('MICROSOFT_TENANT_ID') ||
      this.configService.get<string>('MS_TENANT_ID') ||
      'common'
    ).trim();
    return `https://login.microsoftonline.com/${tenant}`;
  }

  private get clientId(): string {
    return (
      this.configService.get<string>('MICROSOFT_CLIENT_ID') ||
      this.configService.get<string>('MS_CLIENT_ID', '')
    ).trim();
  }

  private get clientSecret(): string {
    return (
      this.configService.get<string>('MICROSOFT_CLIENT_SECRET') ||
      this.configService.get<string>('MS_CLIENT_SECRET', '')
    ).trim();
  }

  private get redirectUri(): string {
    return (
      this.configService.get<string>('MICROSOFT_REDIRECT_URI') ||
      this.configService.get<string>('MS_REDIRECT_URI') ||
      'http://localhost:8000/api/integrations/microsoft/callback'
    ).trim();
  }

  getAuthUrl(): string {
    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri,
      response_mode: 'query',
      scope: this.SCOPES.join(' '),
      prompt: 'consent',
    });
    return `${this.authority}/oauth2/v2.0/authorize?${params.toString()}`;
  }

  async handleCallback(code: string): Promise<{ success: boolean; email?: string; error?: string }> {
    try {
      const tokenResponse = await axios.post(
        `${this.authority}/oauth2/v2.0/token`,
        new URLSearchParams({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          code,
          redirect_uri: this.redirectUri,
          grant_type: 'authorization_code',
          scope: this.SCOPES.join(' '),
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );

      const { access_token, refresh_token, expires_in } = tokenResponse.data;

      // Store tokens
      await this.setSetting('MS_ACCESS_TOKEN', access_token);
      if (refresh_token) {
        await this.setSetting('MS_REFRESH_TOKEN', refresh_token);
      }
      const expiresAt = Date.now() + expires_in * 1000;
      await this.setSetting('MS_TOKEN_EXPIRES_AT', String(expiresAt));

      // Fetch user profile
      const profile = await axios.get(`${this.GRAPH_BASE}/me`, {
        headers: { Authorization: `Bearer ${access_token}` },
      });

      const email = profile.data.mail || profile.data.userPrincipalName || '';
      const displayName = profile.data.displayName || '';
      await this.setSetting('MS_USER_EMAIL', email);
      await this.setSetting('MS_USER_NAME', displayName);
      await this.setSetting('MS_CONNECTED', 'true');

      this.logger.log(`Microsoft account connected: ${email}`);
      return { success: true, email };
    } catch (error) {
      this.logger.error('OAuth callback failed:', error.response?.data || error.message);
      return { success: false, error: error.response?.data?.error_description || error.message };
    }
  }

  async refreshAccessToken(): Promise<string | null> {
    const refreshToken = await this.getSetting('MS_REFRESH_TOKEN');
    if (!refreshToken) {
      this.logger.warn('No refresh token available');
      return null;
    }

    try {
      const tokenResponse = await axios.post(
        `${this.authority}/oauth2/v2.0/token`,
        new URLSearchParams({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
          scope: this.SCOPES.join(' '),
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );

      const { access_token, refresh_token: newRefreshToken, expires_in } = tokenResponse.data;

      await this.setSetting('MS_ACCESS_TOKEN', access_token);
      if (newRefreshToken) {
        await this.setSetting('MS_REFRESH_TOKEN', newRefreshToken);
      }
      const expiresAt = Date.now() + expires_in * 1000;
      await this.setSetting('MS_TOKEN_EXPIRES_AT', String(expiresAt));

      return access_token;
    } catch (error) {
      this.logger.error('Token refresh failed:', error.response?.data || error.message);
      // Mark as disconnected
      await this.setSetting('MS_CONNECTED', 'false');
      return null;
    }
  }

  private async getValidAccessToken(): Promise<string | null> {
    const connected = await this.getSetting('MS_CONNECTED');
    if (connected !== 'true') return null;

    const expiresAt = parseInt(await this.getSetting('MS_TOKEN_EXPIRES_AT') || '0', 10);
    const accessToken = await this.getSetting('MS_ACCESS_TOKEN');

    // Refresh if token expires in less than 5 minutes
    if (Date.now() > expiresAt - 5 * 60 * 1000) {
      return this.refreshAccessToken();
    }

    return accessToken;
  }

  // ── Connection Status ──────────────────────────────────────────

  async getConnectionStatus(): Promise<{
    connected: boolean;
    email?: string;
    displayName?: string;
  }> {
    const connected = await this.getSetting('MS_CONNECTED');
    if (connected !== 'true') {
      return { connected: false };
    }

    const email = await this.getSetting('MS_USER_EMAIL');
    const displayName = await this.getSetting('MS_USER_NAME');
    return { connected: true, email, displayName };
  }

  async disconnect(): Promise<{ success: boolean }> {
    const keys = [
      'MS_ACCESS_TOKEN',
      'MS_REFRESH_TOKEN',
      'MS_TOKEN_EXPIRES_AT',
      'MS_USER_EMAIL',
      'MS_USER_NAME',
      'MS_CONNECTED',
    ];
    for (const key of keys) {
      await this.deleteSetting(key);
    }
    this.logger.log('Microsoft account disconnected');
    return { success: true };
  }

  // ── OneDrive File Operations ───────────────────────────────────

  async listExcelFiles(): Promise<any[]> {
    const token = await this.getValidAccessToken();
    if (!token) {
      throw new Error('Microsoft account not connected or token expired');
    }

    try {
      // Search for Excel files in the user's OneDrive
      const response = await axios.get(
        `${this.GRAPH_BASE}/me/drive/root/search(q='.xlsx')`,
        {
          headers: { Authorization: `Bearer ${token}` },
          params: {
            '$select': 'id,name,size,lastModifiedDateTime,webUrl,parentReference',
            '$top': 50,
          },
        },
      );

      const files = response.data.value || [];
      return files.map((file: any) => ({
        id: file.id,
        name: file.name,
        size: file.size,
        lastModified: file.lastModifiedDateTime,
        webUrl: file.webUrl,
        folder: file.parentReference?.path?.replace('/drive/root:', '') || '/',
      }));
    } catch (error) {
      this.logger.error('Failed to list OneDrive files:', error.response?.data || error.message);
      throw new Error('Failed to list files from OneDrive');
    }
  }

  async downloadFileContent(fileId: string): Promise<Buffer> {
    const token = await this.getValidAccessToken();
    if (!token) {
      throw new Error('Microsoft account not connected or token expired');
    }

    try {
      const response = await axios.get(
        `${this.GRAPH_BASE}/me/drive/items/${fileId}/content`,
        {
          headers: { Authorization: `Bearer ${token}` },
          responseType: 'arraybuffer',
        },
      );

      return Buffer.from(response.data);
    } catch (error) {
      this.logger.error('Failed to download file:', error.response?.data || error.message);
      throw new Error('Failed to download file from OneDrive');
    }
  }

  async findEmployeeDatesFile(): Promise<any | null> {
    // Deprecated: automatic search for "employee dates" removed.
    // Keep method for backward compatibility but return null so callers don't rely on auto-discovery.
    this.logger.warn('findEmployeeDatesFile() is deprecated and will always return null');
    return null;
  }
}
