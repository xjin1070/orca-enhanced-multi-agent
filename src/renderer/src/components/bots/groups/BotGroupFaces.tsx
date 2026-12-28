import React from 'react'
import { Pause } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { overlapCutoutMask } from '@/lib/overlap-cutout-mask'
import type { Bot } from '../../../../../shared/bot-types'
import {
  BOT_GROUP_FACE_GAP,
  BOT_GROUP_FACE_SLOT,
  type BotGroupFace
} from '../../../../../shared/bots/groups/bot-group-face-layout'
import { BotAvatar, BotAvatarTile } from '../avatars/BotAvatar'

/** A group's overlapping member circles, laid out by one of the face layouts. */
export function BotGroupFaces({
  faces: layout,
  className,
  slot = BOT_GROUP_FACE_SLOT,
  pausedBotIds
}: {
  faces: readonly BotGroupFace<Bot>[]
  /** Sizes the slot the faces fill. */
  className: string
  /** The slot's side in px; the layout is drawn for BOT_GROUP_FACE_SLOT and scaled to it. */
  slot?: number
  /** Members paused only in the group this row belongs to. */
  pausedBotIds?: ReadonlySet<string>
}): React.JSX.Element {
  const faces = scaleBotGroupFaces(layout, slot / BOT_GROUP_FACE_SLOT)
  return (
    <span className={cn('relative block shrink-0', className)} data-testid="bot-group-faces">
      {faces.map((face, index) => {
        const style = botGroupFaceStyle(face, faces.slice(index + 1))
        if ('member' in face.face) {
          const paused =
            face.face.member.paused === true || pausedBotIds?.has(face.face.member.id) === true
          return (
            <React.Fragment key={face.key}>
              <BotAvatar
                bot={face.face.member}
                className={cn('absolute rounded-full', paused && 'opacity-40 saturate-50')}
                style={style}
              />
              {paused ? (
                <span
                  role="img"
                  aria-label="暂停中"
                  title="暂停中，保留在群聊中但不参与新的群聊任务"
                  data-group-face-paused={face.face.member.id}
                  className="pointer-events-none absolute flex items-center justify-center rounded-full bg-background/75 text-foreground ring-1 ring-border"
                  style={style}
                >
                  <Pause aria-hidden className="size-1/2 fill-current" />
                </span>
              ) : null}
            </React.Fragment>
          )
        }
        return (
          <BotAvatarTile
            key={face.key}
            src={null}
            fallback={`+${face.face.more}`}
            className="absolute rounded-full font-medium text-muted-foreground"
            style={style}
          />
        )
      })}
    </span>
  )
}

function scaleBotGroupFaces(
  faces: readonly BotGroupFace<Bot>[],
  scale: number
): readonly BotGroupFace<Bot>[] {
  if (scale === 1) {
    return faces
  }
  return faces.map((face) => ({
    ...face,
    x: face.x * scale,
    y: face.y * scale,
    size: face.size * scale,
    font: face.font * scale
  }))
}

/** Places a circle and cuts a clear gap where a later one overlaps it, so it matches any background. */
function botGroupFaceStyle(
  face: BotGroupFace<Bot>,
  above: readonly BotGroupFace<Bot>[]
): React.CSSProperties {
  return {
    left: face.x,
    top: face.y,
    width: face.size,
    height: face.size,
    fontSize: face.font,
    ...overlapCutoutMask(face, above, BOT_GROUP_FACE_GAP)
  }
}
