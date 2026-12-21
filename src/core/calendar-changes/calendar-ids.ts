import { z } from 'zod';

export const calendarChannelIdSchema = z.uuid().brand<'CalendarChannelId'>();
export const calendarSubscriptionIdSchema = z.uuid().brand<'CalendarSubscriptionId'>();
export type CalendarChannelId = z.infer<typeof calendarChannelIdSchema>;
export type CalendarSubscriptionId = z.infer<typeof calendarSubscriptionIdSchema>;
