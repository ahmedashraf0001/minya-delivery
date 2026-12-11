export const REASON_ACTIONS = ['mark_unavailable', 'cancel', 'reassign', 'mark_refused', 'mark_failed'] as const;
export type ReasonAction = (typeof REASON_ACTIONS)[number];

/** One decision of the admin about one order. The server decides whether it is allowed. */
export type OrderCommand =
  | { readonly orderId: string; readonly action: 'start_review' }
  | {
      readonly orderId: string;
      readonly action: 'approve';
      readonly deliveryFeePiastres: number;
      readonly budgetPiastres: number;
    }
  | { readonly orderId: string; readonly action: 'ask_clarification'; readonly question: string }
  | { readonly orderId: string; readonly action: 'offer'; readonly courierId: string }
  | { readonly orderId: string; readonly action: ReasonAction; readonly reason: string };

/** Sends a decision; true once the server confirmed it. */
export type SendOrderCommand = (command: OrderCommand) => Promise<boolean>;
