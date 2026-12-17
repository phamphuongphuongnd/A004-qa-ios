/**
 * S-18 and S-29, once at the root: the question comes wherever something was tapped, on any screen. It waits until S-10 is
 * gone: iPhone refuses a window while another one is leaving.
 */
import { useCast } from '@/state';
import { useTvPickerOpen } from '@/ui';

import { FormatSheet } from '../formatWarning/FormatSheet';
import { ResumeSheet } from './ResumeSheet';

export function CastPrompts() {
  const prompt = useCast((s) => s.prompt);
  const tv = useCast((s) => s.tv?.name ?? null);
  const now = useTvPickerOpen() ? null : prompt;
  return (
    <>
      <FormatSheet warning={now?.type === 'format' ? now : null} tv={tv} />
      <ResumeSheet place={now?.type === 'resume' ? now : null} />
    </>
  );
}
