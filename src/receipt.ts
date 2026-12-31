import type { Cursor } from './client';

// The receiver may expand the cascade beyond the confirmed children or session days.
export class CascadeConflict extends Error {
  constructor(readonly serverSeq: number, readonly operationId?: string) {
    super('CASCADE_CONFLICT');
  }
}

// The operation was proven at its own journal position. Stop any remaining steps.
export class AppliedRefresh extends Error {
  #next: Cursor;
  constructor(next: Cursor, readonly operationId: string, readonly entityId: string,
    code: 'APPLIED_REFRESH' | 'APPLIED_OUTBOX' = 'APPLIED_REFRESH') {
    super(code);
    this.#next=next;
  }
  get next() {
    return this.#next;
  }
  get data() {
    return { status: 'confirmed', id: this.entityId, operationId: this.operationId };
  }
}
