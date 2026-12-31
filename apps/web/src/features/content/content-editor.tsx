import { observer, useService } from '@rabjs/react';
import { ContentService } from '../workspace/content.service.js';
import type { ContentEditorSlotProps } from '../canvas/slots.js';
import { CodeSurface, FormulaSurface, ImageSurface } from './media-surface.js';
import { TextSurface } from './text-surface.js';

export const ContentEditor = observer(function ContentEditor({ contentId, active }: ContentEditorSlotProps) {
  const contents = useService(ContentService);
  const content = contents.view(contentId);
  if (!content || !active) return null;
  return (
    <div className="content-editor nodrag nopan nowheel">
      {content.kind === 'text' ? <TextSurface contentId={contentId} /> : null}
      {content.kind === 'code' ? <CodeSurface contentId={contentId} /> : null}
      {content.kind === 'formula' ? <FormulaSurface contentId={contentId} /> : null}
      {content.kind === 'image' ? <ImageSurface contentId={contentId} /> : null}
    </div>
  );
});
