/** What `ParameterSlider` hands the platform's native track (`parameter-slider-track.{ios,android}.tsx`). */
export type ParameterSliderTrackProps = {
  /** The control's name, as VoiceOver and TalkBack say it: "Duration". */
  label: string;
  /** The value as it is spoken: "8 seconds". */
  spokenValue: string;
  /** The range as it is spoken: "3 to 15 seconds". */
  spokenRange: string;
  /** The value given to the native slider (`track` in `lib/parameter-slider-model.ts`). */
  value: number;
  min: number;
  max: number;
  step: number;
  /** The tool's accent: the thumb and the filled track. */
  color: string;
  /** Android: the track past the thumb. */
  inactiveColor: string;
  /** The height of the box the track is drawn in. */
  height: number;
  onBegin: () => void;
  onChange: (raw: number) => void;
  onEnd: () => void;
};
