import { InlineError } from '@aeolus-fleet/ui';

/** Why the API refused a step, said on that step with what to do where it says so; nothing while it was not refused. */
export function Refused({ refusal, description }: { refusal: string | undefined; description?: string | undefined }) {
  return refusal === undefined ? null : <InlineError title={refusal} description={description} variant="section" />;
}
