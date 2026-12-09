import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import type { SmsProvider, SmsResult } from './types.js';

const otpText = (otp: string) =>
  `Your Abhedya safety verification code is ${otp}. Valid for 5 minutes. Do not share it with anyone.`;

/**
 * Development provider: logs messages instead of sending them, so the demo
 * runs without SMS fees or DLT approval. The OTP is also returned to the app.
 */
export class DevSmsProvider implements SmsProvider {
  name = 'development';

  async sendOtp(phoneNumber: string, otp: string): Promise<SmsResult> {
    logger.info({ phone: phoneNumber }, '[DEV SMS] OTP dispatched in development mode');
    return { success: true, messageId: `dev_${Date.now()}`, devOtp: otp };
  }

  async sendMessage(phoneNumber: string, text: string): Promise<SmsResult> {
    logger.debug({ phone: phoneNumber }, `[DEV SMS] ${text}`);
    return { success: true, messageId: `dev_${Date.now()}` };
  }
}

/**
 * Twilio Programmable Messaging. Sends our own OTP (the server verifies the
 * hash), so TWILIO_FROM_NUMBER must be a Twilio number or approved sender.
 */
export class TwilioSmsProvider implements SmsProvider {
  name = 'twilio';

  private async send(phoneNumber: string, body: string): Promise<SmsResult> {
    const { accountSid, authToken, fromNumber } = env.twilio;
    if (!accountSid || !authToken || !fromNumber) {
      logger.error('Twilio credentials or TWILIO_FROM_NUMBER missing. Falling back to development logger.');
      return new DevSmsProvider().sendMessage(phoneNumber, body);
    }
    try {
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: phoneNumber, From: fromNumber, Body: body }).toString(),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json()) as { sid?: string; message?: string };
      if (!response.ok) {
        logger.error({ data }, 'Twilio API error');
        return { success: false, error: data.message || 'Failed to send SMS via Twilio' };
      }
      return { success: true, messageId: data.sid };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      logger.error({ error }, 'Twilio request failed');
      return { success: false, error };
    }
  }

  async sendOtp(phoneNumber: string, otp: string): Promise<SmsResult> {
    return this.send(phoneNumber, otpText(otp));
  }

  async sendMessage(phoneNumber: string, text: string): Promise<SmsResult> {
    return this.send(phoneNumber, text);
  }
}

/** MSG91 SendOTP (India, TRAI DLT compliant). */
export class Msg91SmsProvider implements SmsProvider {
  name = 'msg91';

  async sendOtp(phoneNumber: string, otp: string): Promise<SmsResult> {
    const { authKey, templateId, senderId } = env.msg91;
    if (!authKey || !templateId) {
      logger.error('MSG91 credentials or template ID missing. Falling back to development logger.');
      return new DevSmsProvider().sendOtp(phoneNumber, otp);
    }
    try {
      const params = new URLSearchParams({
        template_id: templateId,
        mobile: phoneNumber.replace(/\D/g, ''),
        authkey: authKey,
        otp,
        sender: senderId,
      });
      const response = await fetch(`https://control.msg91.com/api/v5/otp?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json()) as { type?: string; message?: string; request_id?: string };
      if (!response.ok || data.type === 'error') {
        logger.error({ data }, 'MSG91 API error');
        return { success: false, error: data.message || 'Failed to send OTP via MSG91' };
      }
      return { success: true, messageId: data.request_id };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      logger.error({ error }, 'MSG91 request failed');
      return { success: false, error };
    }
  }

  async sendMessage(phoneNumber: string, text: string): Promise<SmsResult> {
    // Free-text SMS in India needs a DLT-approved template per message type.
    logger.warn({ phone: phoneNumber }, 'MSG91 alert templates are not configured; alert SMS logged only');
    return new DevSmsProvider().sendMessage(phoneNumber, text);
  }
}

export function getSmsProvider(): SmsProvider {
  switch (env.smsProvider) {
    case 'twilio':
      return new TwilioSmsProvider();
    case 'msg91':
      return new Msg91SmsProvider();
    default:
      return new DevSmsProvider();
  }
}
