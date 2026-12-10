import { SmsNotSentError, type SmsSender } from "../application/ports.js";

export class LocalSmsSender implements SmsSender {
  constructor(private readonly appEnv: string | undefined) {}

  async sendOtp(_phone: string, otp: string): Promise<void> {
    if (this.appEnv !== "local") {
      throw new SmsNotSentError("local_sms_forbidden");
    }
    console.log(
      JSON.stringify({
        event: "local_sms_otp",
        otp,
      }),
    );
  }
}
