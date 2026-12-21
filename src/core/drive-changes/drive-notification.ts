import { createGoogleNotification } from '../outside-changes/google-notification.js';
import type { DriveChannelId, DriveSubscriptionId } from './drive-ids.js';

export const createDriveNotification = createGoogleNotification<DriveChannelId, DriveSubscriptionId>;
