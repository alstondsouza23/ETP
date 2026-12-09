export interface SmsResult {
  success: boolean;
  messageId?: string;
  error?: string;
  devOtp?: string;
}

export interface SmsProvider {
  name: string;
  sendOtp(phoneNumber: string, otp: string): Promise<SmsResult>;
  /** Free-text message (alerts). */
  sendMessage(phoneNumber: string, text: string): Promise<SmsResult>;
}
