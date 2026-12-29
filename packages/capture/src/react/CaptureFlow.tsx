import type { Silhouette } from '@snapaero/schema';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SoftMask } from '../core/mask.ts';
import { loadPhoto, type Photo, PhotoError } from '../core/photo.ts';
import { mirror, type Rectified, toSilhouette } from '../core/rectify.ts';
import { MediaPipeSegmenter, type Segmenter } from '../segmentation/segmenter.ts';
import { toCanvas, toPng } from './canvas.ts';
import { LevelStep } from './LevelStep.tsx';
import { type CaptureMessages, zhTW } from './messages.ts';
import { PickStep } from './PickStep.tsx';
import { SelectStep } from './SelectStep.tsx';
import { SizeStep } from './SizeStep.tsx';

/**
 * object: side view of a thing in the wind, levelled on its ground line.
 * facade: a building front, straightened by four corners and scaled by height.
 */
export type CaptureMode = 'object' | 'facade';

export interface CaptureFlowProps {
  mode?: CaptureMode;
  /** `silhouette.sourceImage.uri` is a blob: URL. The receiver revokes it. */
  onComplete: (silhouette: Silhouette) => void;
  onCancel?: () => void;
  messages?: CaptureMessages;
  /** Override for tests or for a cloud model. */
  createSegmenter?: () => Segmenter;
}

export type LoadState = { status: 'loading'; progress: number } | { status: 'ready' } | { status: 'failed' };

type Step =
  | { name: 'pick' }
  | { name: 'select'; photo: Photo }
  | { name: 'level'; photo: Photo; mask: SoftMask }
  | { name: 'size'; photo: Photo; mask: SoftMask; rectified: Rectified };

const defaultSegmenter = () => new MediaPipeSegmenter();

export function CaptureFlow(props: CaptureFlowProps) {
  const { mode = 'object', onComplete, onCancel, messages: t = zhTW, createSegmenter = defaultSegmenter } = props;
  const [step, setStep] = useState<Step>({ name: 'pick' });
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [load, setLoad] = useState<LoadState>({ status: 'loading', progress: 0 });
  const segmenter = useRef<Segmenter | null>(null);

  const startLoad = useCallback((s: Segmenter) => {
    setLoad({ status: 'loading', progress: 0 });
    s.load((progress) => {
      if (segmenter.current === s) setLoad({ status: 'loading', progress });
    }).then(
      () => segmenter.current === s && setLoad({ status: 'ready' }),
      () => segmenter.current === s && setLoad({ status: 'failed' }),
    );
  }, []);

  // Start the download while the person is still framing the photo.
  useEffect(() => {
    const s = createSegmenter();
    segmenter.current = s;
    startLoad(s);
    return () => {
      segmenter.current = null;
      s.dispose();
    };
  }, [createSegmenter, startLoad]);

  const pick = async (file: File) => {
    setPhotoError(null);
    try {
      const photo = await loadPhoto(file);
      await segmenter.current?.setImage(photo.canvas);
      setStep({ name: 'select', photo });
    } catch (e) {
      setPhotoError(t.photoError[e instanceof PhotoError ? e.code : 'unreadable']);
    }
  };

  const finish = async (r: Rectified, metersPerPixel: number) => {
    const blob = await toPng(toCanvas(r.image));
    onComplete({
      ...toSilhouette(r, metersPerPixel),
      sourceImage: { uri: URL.createObjectURL(blob), mimeType: blob.type, width: r.width, height: r.height },
    });
  };

  const stepIndex = ['select', 'level', 'size'].indexOf(step.name);

  return (
    <section className="sac-root">
      {stepIndex >= 0 && (
        <ol className="sac-steps">
          {Object.values(t.steps).map((label, i) => (
            <li key={label} aria-current={i === stepIndex ? 'step' : undefined} data-done={i < stepIndex}>
              {label}
            </li>
          ))}
        </ol>
      )}
      {step.name === 'pick' && <PickStep t={t} mode={mode} error={photoError} onPick={pick} onCancel={onCancel} />}
      {/* Kept mounted so that going back keeps the edits. */}
      {step.name !== 'pick' && (
        <SelectStep
          t={t}
          hidden={step.name !== 'select'}
          photo={step.photo}
          load={load}
          segment={(p) => segmenter.current!.segment(p)}
          onRetryLoad={() => segmenter.current && startLoad(segmenter.current)}
          onBack={() => setStep({ name: 'pick' })}
          onNext={(mask) => setStep({ name: 'level', photo: step.photo, mask })}
        />
      )}
      {(step.name === 'level' || step.name === 'size') && (
        <LevelStep
          t={t}
          mode={mode}
          hidden={step.name !== 'level'}
          photo={step.photo}
          mask={step.mask}
          onBack={() => setStep({ name: 'select', photo: step.photo })}
          onNext={(rectified) => setStep({ name: 'size', photo: step.photo, mask: step.mask, rectified })}
        />
      )}
      {step.name === 'size' && (
        <SizeStep
          t={t}
          mode={mode}
          rectified={step.rectified}
          onFlip={() => setStep({ ...step, rectified: mirror(step.rectified) })}
          onBack={() => setStep({ name: 'level', photo: step.photo, mask: step.mask })}
          onDone={(mpp) => finish(step.rectified, mpp)}
        />
      )}
    </section>
  );
}
