import { XIcon } from 'lucide-react'
import { attachmentUrl } from '@/api/endpoints'
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentGroup,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentTrigger,
} from '@/components/ui/attachment'
import { Spinner } from '@/components/ui/spinner'
import { describeImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import type { Attachment as SentAttachment, ImageDraft } from '@/types'

/** Images waiting in the composer: thumbnail, name, size, and a remove button. */
export function DraftAttachments({ images, onRemove }: { images: ImageDraft[]; onRemove: (id: string) => void }) {
  if (images.length === 0) return null
  return (
    <AttachmentGroup role="group" aria-label="Attached images" tabIndex={0} className="mb-2 px-0.5">
      {images.map((image) => (
        <Attachment
          key={image.id}
          size="sm"
          state={image.state}
          className="max-w-56 min-w-0 border-border-subtle bg-card"
        >
          <AttachmentMedia variant="image" className="w-9">
            <img src={image.preview} alt="" />
            {image.state === 'processing' ? (
              <Spinner className="absolute size-4 text-foreground/70" aria-hidden="true" />
            ) : null}
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle className="font-normal">{image.name}</AttachmentTitle>
            <AttachmentDescription>
              {image.state === 'error'
                ? image.error
                : image.state === 'processing'
                  ? 'Preparing…'
                  : describeImage(image.mimeType, image.size)}
            </AttachmentDescription>
          </AttachmentContent>
          <AttachmentActions>
            <AttachmentAction aria-label={`Remove ${image.name}`} onClick={() => onRemove(image.id)}>
              <XIcon />
            </AttachmentAction>
          </AttachmentActions>
        </Attachment>
      ))}
    </AttachmentGroup>
  )
}

/** Images sent with a message. Each opens full size in a new tab. */
export function SentAttachments({ attachments, className }: { attachments: SentAttachment[]; className?: string }) {
  if (attachments.length === 0) return null
  return (
    <AttachmentGroup role="group" aria-label="Attached images" className={cn('justify-end', className)}>
      {attachments.map((item, index) => {
        const name = item.name ?? `Image ${index + 1}`
        return (
          <Attachment key={item.id} orientation="vertical" className="w-36 border-border-subtle bg-card">
            <AttachmentMedia variant="image">
              <img src={attachmentUrl(item.id)} alt={name} />
            </AttachmentMedia>
            <AttachmentContent>
              <AttachmentTitle className="font-normal">{name}</AttachmentTitle>
              {item.size ? (
                <AttachmentDescription>{describeImage(item.mimeType, item.size)}</AttachmentDescription>
              ) : null}
            </AttachmentContent>
            <AttachmentTrigger
              render={<a href={attachmentUrl(item.id)} target="_blank" rel="noreferrer" aria-label={`Open ${name}`} />}
            />
          </Attachment>
        )
      })}
    </AttachmentGroup>
  )
}
