import { expect } from 'vitest';
import { DomainError, type DomainErrorCode } from '../../lib/domainError.js';

export function expectDomainError(fn: () => unknown, code: DomainErrorCode): DomainError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe(code);
    return err as DomainError;
  }
  expect.unreachable(`Expected DomainError(${code}), but no error was thrown`);
}
