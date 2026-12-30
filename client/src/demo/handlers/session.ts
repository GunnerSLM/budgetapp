import { updateSettingsSchema } from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoRouteHandler } from '../types';

export const sessionHandlers: DemoRouteHandler[] = [
  {
    method: '*',
    pattern: /^\/owner(?:\/.*)?$/,
    handle() {
      throw new ApiError('Owner access is disabled in demo mode', 403);
    },
  },
  {
    method: 'GET',
    pattern: /^\/me$/,
    handle(ctx) {
      return { ...ctx.store.getState().member };
    },
  },
  {
    method: 'GET',
    pattern: /^\/settings$/,
    handle(ctx) {
      return { ...ctx.store.getState().settings };
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/settings$/,
    handle(ctx, req) {
      const input = ctx.parseBody(updateSettingsSchema, req.body ?? {});
      const state = ctx.store.getState();
      state.settings = {
        ...state.settings,
        ...(input.currencyCode !== undefined ? { currencyCode: input.currencyCode } : {}),
        ...(input.locale !== undefined ? { locale: input.locale } : {}),
        ...(input.theme !== undefined ? { theme: input.theme } : {}),
      };
      ctx.store.save();
      return { ...state.settings };
    },
  },
];
