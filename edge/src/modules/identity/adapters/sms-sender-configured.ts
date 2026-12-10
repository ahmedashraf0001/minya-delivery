import { SmsNotSentError, type SmsSender } from "../application/ports.js";

export class ConfiguredSmsSender implements SmsSender {
  constructor(readonly providerName: string) {}

  async sendOtp(_phone: string, _otp: string): Promise<void> {
    throw new SmsNotSentError("not_configured");
  }
}
