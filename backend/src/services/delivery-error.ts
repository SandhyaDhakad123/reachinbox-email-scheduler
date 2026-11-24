export type DeliveryFailureKind = "permanent" | "definite" | "ambiguous";

export class DeliveryError extends Error {
  constructor(
    readonly kind: DeliveryFailureKind,
    message: string,
  ) {
    super(message);
    this.name = "DeliveryError";
  }
}
