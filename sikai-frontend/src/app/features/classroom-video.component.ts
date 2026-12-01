import { LanguageService } from '../core/language.service';
import { Component, DestroyRef, Directive, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { LocalVideoTrack, Participant, Room, RoomEvent, Track } from 'livekit-client';
import type { SwitchBackgroundProcessorOptions } from '@livekit/track-processors';
import { ApiService } from '../core/api.service';
import { ThemeIconComponent } from '../shared/theme-icon.component';

export type ClassroomView = 'presentation' | 'whiteboard' | 'split';
const SPOTLIGHT_ATTRIBUTE = 'sikai.spotlight';
const CLASS_MIC = 'sikai.classMic';
const CLASS_BACKGROUND = 'sikai.classBackground';
const CAMERA_BACKGROUNDS: { id: string; label: string; effect: SwitchBackgroundProcessorOptions }[] = [
  { id: 'none', label: 'Off', effect: { mode: 'disabled' } },
  { id: 'blur', label: 'Blur', effect: { mode: 'background-blur', blurRadius: 14 } },
  { id: 'learning', label: 'Learning studio', effect: { mode: 'virtual-background', imagePath: '/assets/images/online-learning.png' } },
  { id: 'music', label: 'Nepali music', effect: { mode: 'virtual-background', imagePath: '/assets/images/nepali-music.png' } },
  { id: 'art', label: 'Thangka art', effect: { mode: 'virtual-background', imagePath: '/assets/images/thangka-art.png' } },
];

@Directive({ selector: '[classroomTrack]', standalone: true })
export class ClassroomTrackDirective {
  readonly classroomTrack = input<Track>();
  private readonly element = inject<ElementRef<HTMLMediaElement>>(ElementRef);

  constructor() {
    effect(onCleanup => {
      const track = this.classroomTrack();
      if (!track) return;
      const media = this.element.nativeElement;
      track.attach(media);
      onCleanup(() => { track.detach(media); });
    });
  }
}

interface VideoParticipant {
  id: string;
  name: string;
  local: boolean;
  microphone: boolean;
  camera?: Track;
  spotlight?: string;
  classMic?: string;
  classBackground?: string;
  screen?: Track;
  audio: { id: string; track: Track }[];
}

@Component({
  selector: 'app-classroom-video',
  standalone: true,
  imports: [ClassroomTrackDirective, ThemeIconComponent],
  templateUrl: './classroom-video.component.html',
  styleUrl: './classroom-video.component.css',
})
export class ClassroomVideoComponent {
  readonly language = inject(LanguageService);
  readonly slotId = input.required<string>();
  readonly view = input<ClassroomView>('whiteboard');
  readonly instructorId = input('');
  readonly shareChanged = output<boolean>();
  readonly expandPresentation = output<void>();
  readonly left = output<void>();
  private readonly api = inject(ApiService);
  private room?: Room;
  readonly audioOnly = signal(false);
  readonly receiveScreen = signal(false);
  readonly connectionNotice = signal('');
  readonly needsRejoin = signal(false);
  readonly cameraPreview = signal<MediaStream | null>(null);
  readonly checkingDevice = signal(false);
  readonly micLevel = signal(0);
  readonly micPreviewReady = signal(false);
  readonly deviceMessage = signal('');
  private micPreview?: MediaStream;
  private audioContext?: AudioContext;
  private meter?: number;
  private deviceCheckId = 0;
  readonly state = signal<'idle' | 'connecting' | 'connected' | 'reconnecting'>('idle');
  readonly participants = signal<VideoParticipant[]>([]);
  readonly collapsed = signal(false);
  readonly gallery = signal(false);
  readonly activeSpeakers = signal<string[]>([]);
  readonly fullscreen = signal(false);
  readonly screenZoom = signal(100);
  readonly spotlightId = computed(() => this.participants().find(person => person.id === this.instructorId())?.spotlight || '');
  readonly spotlightedParticipant = computed(() => this.participants().find(person =>
    person.id === this.spotlightId() && person.camera));
  readonly changingSpotlight = signal(false);
  private readonly instructor = computed(() => this.participants().find(person => person.id === this.instructorId()));
  readonly classMic = computed(() => this.instructor()?.classMic || '');
  readonly classBackground = computed(() => this.instructor()?.classBackground || '');
  readonly students = computed(() => this.participants().filter(person => person.id !== this.instructorId()));
  readonly invitedToSpeak = computed(() => !!this.classMic() &&
    this.students().some(person => person.local && person.id === this.classMic()));
  readonly studentMicLocked = computed(() => !this.canShare() && !!this.classMic() && !this.invitedToSpeak());
  readonly changingClassControls = signal(false);
  readonly compactCameras = computed(() => this.view() === 'split' &&
    (!!this.spotlightedParticipant() || this.sharedScreens().length > 0) && !this.gallery());
  readonly orderedParticipants = computed(() => {
    const people = this.participants();
    const teacher = people.find(person => person.id === this.instructorId());
    return teacher ? [teacher, ...people.filter(person => person !== teacher)] : people;
  });
  readonly sharedScreens = computed(() => this.participants().filter(person => !!person.screen));
  readonly visibleParticipants = computed(() => this.compactCameras() ? this.orderedParticipants().slice(0, 4) : this.orderedParticipants());
  private pan?: { pointer: number; viewport: HTMLElement; x: number; y: number; left: number; top: number };
  private hasScreen = false;
  readonly audioBlocked = signal(false);
  readonly microphone = signal(false);
  readonly camera = signal(false);
  readonly cameraBackgrounds = CAMERA_BACKGROUNDS;
  readonly cameraBackground = signal('none');
  private personalBackground = 'none';
  private attemptedBackground?: string;
  private background?: {
    track: LocalVideoTrack;
    processor: ReturnType<typeof import('@livekit/track-processors').BackgroundProcessor>;
  };
  readonly sharing = signal(false);
  readonly canShare = signal(false);
  readonly changingMedia = signal(false);
  readonly error = signal('');

  constructor() {
    effect(() => {
      if (this.state() === 'connected' && this.studentMicLocked() && this.microphone()) {
        untracked(() => { void this.muteStudentMicrophone(); });
      }
    });
    effect(() => {
      const selected = this.canShare() ? '' : this.classBackground();
      const target = selected || this.personalBackground;
      if (!this.camera() || this.state() !== 'connected') {
        this.attemptedBackground = undefined;
        return;
      }
      if (this.changingMedia()) return;
      if (this.cameraBackground() === target) {
        this.attemptedBackground = undefined;
        return;
      }
      if (this.attemptedBackground === target) return;
      this.attemptedBackground = target;
      untracked(() => { void this.applyCameraBackground(target); });
    });
    inject(DestroyRef).onDestroy(() => {
      this.stopDeviceChecks();
      void this.leave();
    });
  }

  async checkDevice(kind: 'camera' | 'microphone'): Promise<void> {
    if (this.checkingDevice()) return;
    const id = ++this.deviceCheckId;
    this.checkingDevice.set(true);
    this.deviceMessage.set('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: kind === 'camera', audio: kind === 'microphone' });
      if (id !== this.deviceCheckId) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      if (kind === 'camera') {
        this.cameraPreview()?.getTracks().forEach(track => track.stop());
        this.cameraPreview.set(stream);
        this.deviceMessage.set('Camera ready.');
      } else {
        this.stopMicPreview();
        this.micPreview = stream;
        this.audioContext = new AudioContext();
        const analyser = this.audioContext.createAnalyser();
        this.audioContext.createMediaStreamSource(stream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        this.meter = window.setInterval(() => {
          analyser.getByteTimeDomainData(samples);
          const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value - 128)), 0);
          this.micLevel.set(Math.min(100, Math.round(peak * 100 / 48)));
        }, 100);
        await this.audioContext.resume();
        if (id === this.deviceCheckId) {
          this.micPreviewReady.set(true);
          this.deviceMessage.set('Speak to check your microphone level.');
        }
      }
    } catch {
      if (id !== this.deviceCheckId) return;
      if (kind === 'microphone') this.stopMicPreview();
      this.deviceMessage.set(kind === 'camera'
        ? 'Camera unavailable. Check permissions, or join with audio only.'
        : 'Microphone unavailable. Check permissions. You can still join and listen.');
    } finally {
      if (id === this.deviceCheckId) this.checkingDevice.set(false);
    }
  }

  private stopMicPreview(): void {
    window.clearInterval(this.meter);
    this.micPreview?.getTracks().forEach(track => track.stop());
    this.micPreview = undefined;
    void this.audioContext?.close().catch(() => undefined);
    this.audioContext = undefined;
    this.micLevel.set(0);
    this.micPreviewReady.set(false);
  }

  stopDeviceChecks(): void {
    this.deviceCheckId++;
    this.cameraPreview()?.getTracks().forEach(track => track.stop());
    this.cameraPreview.set(null);
    this.stopMicPreview();
    this.checkingDevice.set(false);
    this.deviceMessage.set('');
  }

  async setAudioOnly(enabled: boolean): Promise<void> {
    const room = this.room;
    if (!room || this.state() !== 'connected' || this.changingMedia()) return;
    this.changingMedia.set(true);
    try {
      if (enabled && room.localParticipant.isCameraEnabled) await room.localParticipant.setCameraEnabled(false);
      if (enabled && room.localParticipant.isScreenShareEnabled) await room.localParticipant.setScreenShareEnabled(false);
      if (this.room !== room) return;
      this.audioOnly.set(enabled);
      this.receiveScreen.set(false);
      this.refresh(room);
    } catch {
      if (this.room === room) this.error.set('Could not change video mode. Try again.');
    } finally {
      if (this.room === room) this.changingMedia.set(false);
    }
  }

  toggleSharedScreen(): void {
    const room = this.room;
    if (!room || this.state() !== 'connected') return;
    this.receiveScreen.update(show => !show);
    if (this.receiveScreen() && this.view() === 'whiteboard') this.expandPresentation.emit();
    this.refresh(room);
  }

  async join(audioOnly = this.audioOnly()): Promise<void> {
    if (this.room) return;
    this.stopDeviceChecks();
    this.audioOnly.set(audioOnly);
    this.connectionNotice.set('');
    this.error.set('');
    this.state.set('connecting');
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    const refresh = () => {
      if (this.room === room) this.refresh(room);
    };
    for (const event of [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed, RoomEvent.TrackUnpublished, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished, RoomEvent.TrackPublished, RoomEvent.AudioPlaybackStatusChanged, RoomEvent.ParticipantAttributesChanged] as const) {
      room.on(event, refresh);
    }
    room.on(RoomEvent.Reconnecting, () => { if (this.room === room) this.state.set('reconnecting'); });
    room.on(RoomEvent.ActiveSpeakersChanged, speakers => {
      if (this.room === room) this.activeSpeakers.set(speakers.map(speaker => speaker.identity));
    });
    room.on(RoomEvent.Reconnected, () => {
      if (this.room !== room) return;
      this.state.set('connected');
      this.connectionNotice.set('Connection restored.');
      refresh();
    });
    room.on(RoomEvent.Disconnected, () => {
      if (this.room !== room) return;
      this.reset();
      this.needsRejoin.set(true);
      this.error.set('Video disconnected. You can join again.');
    });
    try {
      const credentials = await this.api.request<{ url: string; token: string; canShareScreen: boolean }>(
        'POST', '/live-classes/slots/' + encodeURIComponent(this.slotId()) + '/video-token');
      if (this.room !== room) return;
      await room.connect(credentials.url, credentials.token, { autoSubscribe: false });
      if (this.room !== room) {
        await room.disconnect();
        return;
      }
      this.canShare.set(credentials.canShareScreen);
      if (this.needsRejoin()) this.connectionNotice.set('You rejoined the class.');
      this.needsRejoin.set(false);
      this.state.set('connected');
      refresh();
    } catch (error) {
      if (this.room !== room) return;
      this.reset();
      await room.disconnect();
      this.error.set(error instanceof Error ? error.message : 'Unable to join the video call.');
    }
  }

  async leave(): Promise<void> {
    const room = this.room;
    this.reset();
    if (room) await room.disconnect();
  }

  async leaveClass(): Promise<void> {
    try { await this.leave(); } finally { this.left.emit(); }
  }

  async setSpotlight(participantId = ''): Promise<void> {
    const room = this.room;
    if (!room || !this.canShare() || room.localParticipant.identity !== this.instructorId() ||
        this.state() !== 'connected' || this.changingSpotlight()) return;
    if (participantId && !this.participants().some(person => person.id === participantId && person.camera)) return;
    this.changingSpotlight.set(true);
    this.error.set('');
    try {
      await room.localParticipant.setAttributes({ [SPOTLIGHT_ATTRIBUTE]: participantId });
    } catch {
      if (this.room === room) this.error.set('Could not update the class spotlight. Try again.');
    } finally {
      if (this.room === room) this.changingSpotlight.set(false);
    }
  }

  async setClassMic(speaker: string): Promise<void> {
    if (speaker && speaker !== 'muted' && !this.students().some(student => student.id === speaker)) return;
    await this.setClassAttribute(CLASS_MIC, speaker);
  }

  async setClassBackground(select: HTMLSelectElement): Promise<void> {
    const id = select.value;
    if (!id || CAMERA_BACKGROUNDS.some(option => option.id === id)) {
      await this.setClassAttribute(CLASS_BACKGROUND, id);
    }
    select.value = this.classBackground();
  }

  private async setClassAttribute(key: string, value: string): Promise<void> {
    const room = this.room;
    if (!room || !this.canShare() || room.localParticipant.identity !== this.instructorId() ||
        this.state() !== 'connected' || this.changingClassControls()) return;
    this.changingClassControls.set(true);
    this.error.set('');
    try {
      await room.localParticipant.setAttributes({ [key]: value });
      if (this.room === room) this.refresh(room);
    } catch {
      if (this.room === room) this.error.set('Could not update the class controls. Try again.');
    } finally {
      if (this.room === room) this.changingClassControls.set(false);
    }
  }

  private async muteStudentMicrophone(): Promise<void> {
    const room = this.room;
    if (!room || room.localParticipant.identity === this.instructorId()) return;
    try {
      await room.localParticipant.setMicrophoneEnabled(false);
      if (this.room === room) this.refresh(room);
    } catch {
      if (this.room === room) this.error.set('Could not mute your microphone. Please mute it manually.');
    }
  }

  async toggleFullscreen(stage: HTMLElement): Promise<void> {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (stage.requestFullscreen) {
      try {
        await stage.requestFullscreen();
        return;
      } catch { /* Presentation view is available if fullscreen is blocked. */ }
    }
    this.expandPresentation.emit();
  }

  updateFullscreen(): void {
    this.fullscreen.set(!!document.fullscreenElement);
  }

  setScreenZoom(value: number, viewport: HTMLElement): void {
    const zoom = Math.max(100, Math.min(800, Math.round(value)));
    if (zoom === this.screenZoom()) return;
    const x = viewport.scrollWidth ? (viewport.scrollLeft + viewport.clientWidth / 2) / viewport.scrollWidth : .5;
    const y = viewport.scrollHeight ? (viewport.scrollTop + viewport.clientHeight / 2) / viewport.scrollHeight : .5;
    this.screenZoom.set(zoom);
    requestAnimationFrame(() => {
      if (!viewport.isConnected || this.screenZoom() !== zoom) return;
      viewport.scrollTo(x * viewport.scrollWidth - viewport.clientWidth / 2,
        y * viewport.scrollHeight - viewport.clientHeight / 2);
    });
  }

  showActualSize(video: HTMLVideoElement, viewport: HTMLElement): void {
    if (!video.videoWidth || !video.videoHeight || !viewport.clientWidth || !viewport.clientHeight) return;
    const fitScale = Math.min(viewport.clientWidth / video.videoWidth, viewport.clientHeight / video.videoHeight);
    this.setScreenZoom(100 / fitScale, viewport);
  }

  startPan(event: PointerEvent, viewport: HTMLElement): void {
    if (this.screenZoom() === 100 || event.pointerType === 'touch' || event.button !== 0 || this.pan) return;
    event.preventDefault();
    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(event.pointerId);
    this.pan = { pointer: event.pointerId, viewport, x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
  }

  movePan(event: PointerEvent): void {
    const pan = this.pan;
    if (pan?.pointer !== event.pointerId) return;
    pan.viewport.scrollLeft = pan.left + pan.x - event.clientX;
    pan.viewport.scrollTop = pan.top + pan.y - event.clientY;
  }

  stopPan(event: PointerEvent): void {
    if (this.pan?.pointer === event.pointerId) this.pan = undefined;
  }

  async toggle(kind: 'camera' | 'microphone' | 'screen'): Promise<void> {
    const room = this.room;
    if (!room || this.state() !== 'connected' || this.changingMedia()) return;
    if (kind === 'screen' && !this.canShare()) return;
    if (this.audioOnly() && kind !== 'microphone') return;
    if (kind === 'microphone' && this.studentMicLocked() && !this.microphone()) return;
    this.changingMedia.set(true);
    this.error.set('');
    try {
      const local = room.localParticipant;
      if (kind === 'camera') await local.setCameraEnabled(!local.isCameraEnabled);
      else if (kind === 'microphone') await local.setMicrophoneEnabled(!local.isMicrophoneEnabled);
      else await local.setScreenShareEnabled(!local.isScreenShareEnabled,
        { contentHint: 'text', video: { displaySurface: 'browser' } },
        { screenShareEncoding: { maxBitrate: 5_000_000, maxFramerate: 15 }, degradationPreference: 'maintain-resolution' });
      if (this.room === room) this.refresh(room);
    } catch {
      if (this.room === room) this.error.set('Could not start ' + (kind === 'screen' ? 'screen sharing' : 'the ' + kind) + '. Check your browser permissions.');
    } finally {
      if (this.room === room) this.changingMedia.set(false);
    }
  }

  positionBackgroundPicker(button: HTMLButtonElement, picker: HTMLElement): void {
    const bounds = button.getBoundingClientRect();
    picker.style.setProperty('--picker-top', `${bounds.bottom + 8}px`);
    picker.style.setProperty('--picker-right', `${Math.max(8, document.documentElement.clientWidth - bounds.right)}px`);
  }

  async changeCameraBackground(id: string): Promise<void> {
    if ((!this.canShare() && this.classBackground()) || this.changingMedia()) return;
    this.personalBackground = id;
    this.attemptedBackground = id;
    await this.applyCameraBackground(id);
  }

  private async applyCameraBackground(id: string): Promise<void> {
    const room = this.room;
    const track = room?.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
    const choice = CAMERA_BACKGROUNDS.find(option => option.id === id);
    if (!room || !(track instanceof LocalVideoTrack) || !choice || !this.camera() ||
        this.state() !== 'connected' || this.changingMedia() || this.cameraBackground() === id) return;
    this.changingMedia.set(true);
    this.error.set('');
    try {
      let background = this.background;
      if (!background && choice.effect.mode !== 'disabled') {
        const { BackgroundProcessor, supportsBackgroundProcessors } = await import('@livekit/track-processors');
        if (this.room !== room || room.localParticipant.getTrackPublication(Track.Source.Camera)?.track !== track) return;
        if (!supportsBackgroundProcessors()) {
          this.error.set('Camera backgrounds are unavailable in this browser.');
          return;
        }
        const processor = BackgroundProcessor({ mode: 'disabled' });
        try {
          await track.setProcessor(processor);
        } catch (error) {
          if (track.getProcessor() === processor) await track.stopProcessor().catch(() => undefined);
          else await processor.destroy().catch(() => undefined);
          throw error;
        }
        if (this.room !== room || room.localParticipant.getTrackPublication(Track.Source.Camera)?.track !== track) {
          await track.stopProcessor();
          return;
        }
        this.background = background = { track, processor };
      }
      await background?.processor.switchTo(choice.effect);
      if (this.room === room) this.cameraBackground.set(choice.id);
    } catch {
      if (this.room === room) this.error.set('Could not apply the camera background. Check your connection and try again.');
    } finally {
      if (this.room === room) this.changingMedia.set(false);
    }
  }

  async enableAudio(): Promise<void> {
    const room = this.room;
    if (!room) return;
    try { await room.startAudio(); } catch { this.error.set('The browser blocked audio playback.'); }
  }

  private refresh(room: Room): void {
    const local = room.localParticipant;
    if (this.state() === 'connected') {
      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          const subscribe = !this.audioOnly() || publication.kind === Track.Kind.Audio ||
            (this.receiveScreen() && publication.source === Track.Source.ScreenShare);
          if (publication.isDesired !== subscribe) publication.setSubscribed(subscribe);
        }
      }
    }
    if (this.background && this.background.track !== local.getTrackPublication(Track.Source.Camera)?.track) {
      this.background = undefined;
      this.attemptedBackground = undefined;
      this.cameraBackground.set('none');
    }
    const participants = [local, ...room.remoteParticipants.values()];
    this.participants.set(participants.map(participant => this.participantView(participant, participant === local)));
    const sharingScreen = this.sharedScreens().length > 0;
    if (sharingScreen !== this.hasScreen) {
      this.hasScreen = sharingScreen;
      if (!sharingScreen) this.screenZoom.set(100);
      this.shareChanged.emit(sharingScreen);
    }
    this.microphone.set(local.isMicrophoneEnabled);
    this.camera.set(local.isCameraEnabled);
    this.sharing.set(local.isScreenShareEnabled);
    this.audioBlocked.set(!room.canPlaybackAudio);
  }

  private participantView(participant: Participant, local: boolean): VideoParticipant {
    const video = (source: Track.Source) => {
      const publication = participant.getTrackPublication(source);
      return publication?.isSubscribed && !publication.isMuted ? publication.track : undefined;
    };
    const audio = local ? [] : [...participant.audioTrackPublications.values()].flatMap(publication =>
      publication.track ? [{ id: publication.trackSid, track: publication.track }] : []);
    return { id: participant.identity, name: participant.name || 'Participant', local,
      microphone: participant.isMicrophoneEnabled, camera: video(Track.Source.Camera),
      screen: video(Track.Source.ScreenShare), spotlight: participant.attributes[SPOTLIGHT_ATTRIBUTE],
      classMic: participant.attributes[CLASS_MIC], classBackground: participant.attributes[CLASS_BACKGROUND], audio };
  }

  private reset(): void {
    this.room = undefined;
    this.state.set('idle');
    this.participants.set([]);
    this.activeSpeakers.set([]);
    this.gallery.set(false);
    this.screenZoom.set(100);
    this.pan = undefined;
    if (this.hasScreen) {
      this.hasScreen = false;
      this.shareChanged.emit(false);
    }
    this.microphone.set(false);
    this.camera.set(false);
    this.background = undefined;
    this.personalBackground = 'none';
    this.attemptedBackground = undefined;
    this.cameraBackground.set('none');
    this.sharing.set(false);
    this.canShare.set(false);
    this.audioBlocked.set(false);
    this.changingMedia.set(false);
    this.changingSpotlight.set(false);
    this.changingClassControls.set(false);
  }
}
