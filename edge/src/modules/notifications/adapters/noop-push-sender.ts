import type { PushMessage, PushSendResult, PushSender } from "../application/ports.js";

export class NoopPushSender implements PushSender {
  readonly enabled = false;
  private loggedOnce = false;

  async send(_message: PushMessage): Promise<PushSendResult> {
    if (!this.loggedOnce) {
      this.loggedOnce = true;
      console.log(
        JSON.stringify({
          level: "info",
          event: "push_disabled",
          reason: "fcm_not_configured",
        }),
      );
    }
    return { unregisteredTokens: [] };
  }
}
