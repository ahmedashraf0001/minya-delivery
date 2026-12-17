import { describe, expect, it } from 'vitest';
import { googleAnswerOf } from '../src/features/auth/authService';

const HOME = 'http://127.0.0.1:5173/';

describe('googleAnswerOf', () => {
  it('finds nothing in a plain address', () => {
    expect(googleAnswerOf(HOME)).toBe('none');
    expect(googleAnswerOf(`${HOME}#map`)).toBe('none');
  });

  it('sees a code and a failure as an answer', () => {
    expect(googleAnswerOf(`${HOME}?code=abc`)).toBe('answered');
    expect(googleAnswerOf(`${HOME}?error=server_error&error_description=x`)).toBe('answered');
    expect(googleAnswerOf(`${HOME}#error=server_error&error_description=x`)).toBe('answered');
  });

  it('tells backing out from a failure', () => {
    expect(googleAnswerOf(`${HOME}?error=access_denied&error_description=#error=access_denied&sb=`)).toBe('cancelled');
    expect(googleAnswerOf(`${HOME}?error=access_denied&error_code=user_banned`)).toBe('answered');
    expect(googleAnswerOf(`${HOME}#error=access_denied`)).toBe('cancelled');
  });
});
