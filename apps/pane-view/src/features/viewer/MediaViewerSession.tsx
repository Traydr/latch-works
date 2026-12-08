import { formatBytes } from "@latch-works/media-domain";
import { Download, Image, Maximize, Minimize, X } from "lucide-react";
import {
  type JSX,
  lazy,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { fullViewVariant, PREVIEW_CSS_WIDTH } from "@/features/delivery/delivery-contract";
import { PaneViewImage } from "@/features/delivery/PaneViewImage";
import { devicePixelWidth } from "@/features/delivery/useDeliveryUrl";
import type { GalleryMedia } from "@/features/library/listing-contract";
import { useLibraryViewerState } from "@/features/viewer/use-library-viewer-state";
import { COPY_PATH_ICONS, COPY_PATH_LABELS } from "@/hooks/copy-path-status";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { type CopyStatus, useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { useIsMobile } from "@/hooks/use-mobile";
import { useViewerChromeIdle, type ViewerChromeIdle } from "@/hooks/use-viewer-chrome-idle";
import { useOpenOriginal } from "./use-open-original";
import { useViewerDialog } from "./useViewerDialog";
import { useViewerKeyboard } from "./useViewerKeyboard";
import { ViewerStage } from "./ViewerStage";
import type { VideoStatus } from "./video-player/useVideoPlayback";
import { VideoViewer } from "./video-player/VideoViewer";
import { ChromeRegion, formatClock } from "./video-player/video-player-controls";
import { IconButton, ViewerTopBar } from "./viewer-chrome";

const PdfViewer = lazy(() =>
  import("@/features/viewer/PdfViewer").then((module) => ({ default: module.PdfViewer })),
);

export interface MediaViewerSessionProps {
  autoplayVideos: boolean;
  canStepBackward: boolean;
  canStepForward: boolean;
  item: GalleryMedia;
  loopVideos: boolean;
  onClose: () => void;
  onStep: (delta: -1 | 1) => void;
  rememberViewerPosition: boolean;
}

/**
 * The viewer. Its dialog (and the fullscreen it may hold), the idle chrome,
 * the title bar and prev/next outlive a step; only the media and its playback
 * state remount per item.
 */
export function MediaViewerSession({
  autoplayVideos,
  canStepBackward,
  canStepForward,
  item,
  loopVideos,
  onClose,
  onStep,
  rememberViewerPosition,
}: MediaViewerSessionProps): JSX.Element {
  const isMobile = useIsMobile();
  const { openOriginal, originalDialog } = useOpenOriginal();
  const isCoarsePointer = useCoarsePointer();
  const isVideoItem = item.mediaType === "video";
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const dialog = useViewerDialog(item.id, videoRef);
  const [videoStatus, setVideoStatus] = useState<(VideoStatus & { mediaId: string }) | null>(null);
  const [originalShownFor, setOriginalShownFor] = useState<string | null>(null);
  const pathCopy = useCopyToClipboard();
  // Tagged with the media id, so a step starts the next item paused and unmeasured.
  const currentVideo = videoStatus?.mediaId === item.id ? videoStatus : null;
  const playing = currentVideo?.playing ?? false;
  const duration = currentVideo?.duration ?? 0;
  const showOriginal = originalShownFor === item.id;

  // Video chrome pins while paused and idles away during playback on every device;
  // other media keep the old rule (idle on desktop, tap to toggle on mobile).
  const chrome = useViewerChromeIdle({
    idleOnMobile: isVideoItem,
    isMobile,
    pinned: isVideoItem && !playing,
  });

  const { chromeVisible, revealChrome, toggleChrome } = chrome;
  const revealForItem = useEffectEvent(() => revealChrome());

  useEffect(() => {
    // Each item arrives with the chrome showing, as when every step remounted the viewer;
    // a phone's step zone also toggles the chrome, which would otherwise hide it every other step.
    revealForItem();
  }, [item.id]);

  const reportVideo = useCallback((mediaId: string, patch: Partial<VideoStatus>): void => {
    setVideoStatus((current) => {
      const base =
        current?.mediaId === mediaId ? current : { duration: 0, mediaId, playing: false };

      return { ...base, ...patch };
    });
  }, []);

  useViewerKeyboard({
    keys: {
      // biome-ignore lint/correctness/noComponentHookFactories: a key name, not a component.
      ArrowLeft: () => onStep(-1),
      // biome-ignore lint/correctness/noComponentHookFactories: a key name, not a component.
      ArrowRight: () => onStep(1),
      Escape: onClose,
      e: () => onStep(1),
      q: () => onStep(-1),
    },
    onAnyKey: revealChrome,
  });

  return (
    // The dialog is the correct modal primitive; pointer handlers only manage transient chrome.
    // react-doctor-disable-next-line react-doctor/no-noninteractive-element-interactions
    <dialog
      ref={dialog.dialogRef}
      className={`dark fixed inset-0 z-50 m-0 h-dvh max-h-none w-screen max-w-none border-y-0 border-r-(length:--safe-area-right) border-l-(length:--safe-area-left) border-transparent bg-zinc-950/95 p-0 text-zinc-100 ${!isMobile && !chromeVisible ? "cursor-none" : ""}`}
      aria-label={`Viewer for ${item.name}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={toggleChrome}
      onMouseMove={() => {
        // Touch taps synthesize a mousemove; only a real cursor should wake the chrome.
        if (!isCoarsePointer) revealChrome();
      }}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse") revealChrome();
      }}
    >
      {/* Chromium will not put a dialog itself in fullscreen, so this wrapper goes instead. */}
      <div ref={dialog.fullscreenRef} className="relative h-full w-full">
        <ViewerTitleBar
          chrome={chrome}
          closeButtonRef={dialog.closeButtonRef}
          copyStatus={pathCopy.status}
          duration={duration}
          isFullscreen={dialog.isFullscreen}
          item={item}
          onClose={onClose}
          onCopyPath={() => void pathCopy.copy(item.path)}
          onDownload={() => {
            // The original plays on its own; the viewer's copy waits where it was.
            videoRef.current?.pause();
            openOriginal(item);
          }}
          onToggleFullscreen={dialog.toggleFullscreen}
          onToggleOriginal={() =>
            setOriginalShownFor((current) => (current === item.id ? null : item.id))
          }
          showOriginal={showOriginal}
        />
        <ViewerNavigation
          canStepBackward={canStepBackward}
          canStepForward={canStepForward}
          chrome={chrome}
          mediaType={item.mediaType}
          onStep={onStep}
        />
        {item.mediaType === "video" ? (
          <VideoViewer
            key={item.id}
            autoplay={autoplayVideos}
            chrome={chrome}
            isCoarsePointer={isCoarsePointer}
            loop={loopVideos}
            mediaId={item.id}
            rememberPosition={rememberViewerPosition}
            reportStatus={reportVideo}
            revision={item.sha256}
            status={{ duration, playing }}
            videoRef={videoRef}
          />
        ) : (
          <ViewerStage
            key={item.id}
            // Touch has no cursor to wake the chrome; a tap on the image or page shows or hides it.
            onTap={() => {
              if (isCoarsePointer) toggleChrome();
            }}
          >
            {item.mediaType === "pdf" ? (
              <ViewerPdf item={item} rememberPosition={rememberViewerPosition} />
            ) : (
              <PaneViewImage
                alt={item.name}
                className="max-h-full max-w-full object-contain"
                mediaId={item.id}
                objectFit="contain"
                revision={item.sha256}
                variant={showOriginal ? "original" : fullViewVariant(item.mediaType)}
                width={devicePixelWidth(PREVIEW_CSS_WIDTH.viewer)}
              />
            )}
          </ViewerStage>
        )}
      </div>
      {originalDialog}
    </dialog>
  );
}

/** The item's size, type, and (for a video) measured length, as the title bar's second line. */
function itemDetails(item: GalleryMedia, measuredDuration: number): string[] {
  const details = [formatBytes(item.size), item.extension.toUpperCase()];

  if (item.mediaType === "video" && measuredDuration > 0) {
    details.push(formatClock(measuredDuration));
  }

  return details;
}

function ViewerTitleBar({
  chrome,
  closeButtonRef,
  copyStatus,
  duration,
  isFullscreen,
  item,
  onClose,
  onCopyPath,
  onDownload,
  onToggleFullscreen,
  onToggleOriginal,
  showOriginal,
}: {
  chrome: ViewerChromeIdle;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  copyStatus: CopyStatus;
  /** The video's measured length, in seconds. */
  duration: number;
  isFullscreen: boolean;
  item: GalleryMedia;
  onClose: () => void;
  onCopyPath: () => void;
  onDownload: () => void;
  onToggleFullscreen: () => void;
  onToggleOriginal: () => void;
  showOriginal: boolean;
}): JSX.Element {
  return (
    <ViewerTopBar visibilityClass={chrome.chromeVisibilityClass}>
      <ChromeRegion
        className="flex items-center justify-between gap-2 sm:gap-3"
        hidden={!chrome.chromeVisible}
        onReveal={chrome.revealChrome}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white">{item.name}</p>
          <p className="truncate text-xs text-white/70">
            {itemDetails(item, duration).join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <IconButton
            icon={COPY_PATH_ICONS[copyStatus]}
            label="Copy path"
            onClick={onCopyPath}
            size="sm"
            title={COPY_PATH_LABELS[copyStatus]}
            tone="bar"
          />
          <span aria-live="polite" className="sr-only">
            {copyStatus === "idle" ? "" : COPY_PATH_LABELS[copyStatus]}
          </span>
          <IconButton icon={Download} label="Download" onClick={onDownload} size="sm" tone="bar" />
          {item.mediaType === "image" ? (
            <IconButton
              icon={Image}
              label={showOriginal ? "Show preview" : "Show original"}
              onClick={onToggleOriginal}
              size="sm"
              title={showOriginal ? "Preview" : "Original"}
              tone="bar"
            />
          ) : null}
          <IconButton
            icon={isFullscreen ? Minimize : Maximize}
            label="Toggle fullscreen"
            onClick={onToggleFullscreen}
            size="sm"
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
            tone="bar"
          />
          <IconButton
            ref={closeButtonRef}
            icon={X}
            label="Close viewer"
            onClick={onClose}
            size="sm"
            title="Close"
            tone="bar"
          />
        </div>
      </ChromeRegion>
    </ViewerTopBar>
  );
}

function ViewerNavigation({
  canStepBackward,
  canStepForward,
  chrome,
  mediaType,
  onStep,
}: {
  canStepBackward: boolean;
  canStepForward: boolean;
  chrome: ViewerChromeIdle;
  mediaType: string;
  onStep: (delta: -1 | 1) => void;
}): JSX.Element {
  // A video keeps its picture for play/pause and hold-to-boost; only the edges step, and each
  // edge stays at least 44 px, the smallest target a thumb can hit.
  const zoneWidth = mediaType === "video" ? "w-[max(10%,44px)]" : "w-1/2";

  return (
    <>
      {mediaType !== "pdf" ? (
        <>
          <button
            type="button"
            aria-label="Previous item"
            className={`absolute left-0 top-0 z-10 h-full ${zoneWidth} ${canStepBackward ? "cursor-w-resize" : "cursor-default"} md:hidden`}
            onClick={() => canStepBackward && onStep(-1)}
          />
          <button
            type="button"
            aria-label="Next item"
            className={`absolute right-0 top-0 z-10 h-full ${zoneWidth} ${canStepForward ? "cursor-e-resize" : "cursor-default"} md:hidden`}
            onClick={() => canStepForward && onStep(1)}
          />
        </>
      ) : null}
      <ChromeRegion hidden={!chrome.chromeVisible} onReveal={chrome.revealChrome}>
        <button
          type="button"
          aria-label="Previous item"
          className={`absolute left-3 top-1/2 z-20 hidden h-[25dvh] min-h-11 w-12 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-xl text-white/90 transition-opacity duration-300 hover:bg-violet-500/25 hover:text-violet-100 md:flex ${chrome.chromeVisibilityClass} ${canStepBackward ? "" : "pointer-events-none opacity-40"}`}
          onClick={() => onStep(-1)}
          disabled={!canStepBackward}
        >
          {"<"}
        </button>
        <button
          type="button"
          aria-label="Next item"
          className={`absolute right-3 top-1/2 z-20 hidden h-[25dvh] min-h-11 w-12 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-xl text-white/90 transition-opacity duration-300 hover:bg-violet-500/25 hover:text-violet-100 md:flex ${chrome.chromeVisibilityClass} ${canStepForward ? "" : "pointer-events-none opacity-40"}`}
          onClick={() => onStep(1)}
          disabled={!canStepForward}
        >
          {">"}
        </button>
      </ChromeRegion>
    </>
  );
}

function ViewerPdf({
  item,
  rememberPosition,
}: {
  item: GalleryMedia;
  rememberPosition: boolean;
}): JSX.Element {
  const { flushSave, initialSnapshot, scheduleSave } = useLibraryViewerState(
    rememberPosition ? item.id : undefined,
  );

  useEffect(() => {
    return () => {
      void flushSave();
    };
  }, [flushSave]);

  return (
    <Suspense fallback={<p className="text-sm text-zinc-400">Loading PDF…</p>}>
      <PdfViewer
        initialPage={initialSnapshot?.page}
        mediaId={item.id}
        onPageChange={(page) => scheduleSave({ page })}
        title={item.name}
      />
    </Suspense>
  );
}
