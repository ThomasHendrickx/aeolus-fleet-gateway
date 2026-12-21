import { z } from 'zod';

export const driveChannelIdSchema = z.uuid().brand<'DriveChannelId'>();
export const driveSubscriptionIdSchema = z.uuid().brand<'DriveSubscriptionId'>();
export type DriveChannelId = z.infer<typeof driveChannelIdSchema>;
export type DriveSubscriptionId = z.infer<typeof driveSubscriptionIdSchema>;
