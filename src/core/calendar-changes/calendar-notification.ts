import { createGoogleNotification } from '../outside-changes/google-notification.js';
import type { CalendarChannelId, CalendarSubscriptionId } from './calendar-ids.js';

export const createCalendarNotification = createGoogleNotification<CalendarChannelId, CalendarSubscriptionId>;
