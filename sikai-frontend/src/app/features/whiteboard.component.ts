import { LanguageService } from '../core/language.service';
import { Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiError, ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { isCurrentLiveSlot, latestCompletedSlotId, LIVE_CLASS_JOIN_LEAD_MS, safeMeetingUrl } from '../core/live-classes';
import { LiveClassesService } from '../core/live-classes.service';
import { FlowPreview, NoteKind, NotePatch, StickyNote, WhiteboardNoteComponent } from './whiteboard-note.component';
import { ThemeIconComponent } from '../shared/theme-icon.component';
import { WhiteboardDrawingToolsComponent } from '../shared/whiteboard-drawing-tools.component';
import { ClassroomVideoComponent } from './classroom-video.component';
import { CalculatorPreview, WhiteboardCalculatorComponent } from './whiteboard-calculator.component';
import { earlyMathTools, MATH_AUDIENCES, MATH_SECTIONS, MATH_WIDGETS, MathAudience, MathWidget } from './whiteboard-math-tools';
import { DrawingSettings, DrawingTool, Shape, StrokeStyle, drawingOutline } from './whiteboard-drawing';
import { AssignmentEquationComponent } from './assignment-equation.component';
import { EquationKeypadComponent, selectEquationBlank } from './equation-keypad.component';
import { LiveClassActivitiesComponent } from './live-class-activities.component';
import type { ClassroomView } from './classroom-video.component';

type Tool = DrawingTool;
interface Point { x: number; y: number; }
interface Drawing { tool: Tool; color: string; points: Point[]; label: string; strokeStyle?: StrokeStyle; strokeWidth?: number; boxWidth?: number; equation?: boolean; fontSize?: number; }
interface Mark extends Drawing { id: string; authorId: string; authorName: string; textRevision?: number; }
interface TextAnswer { id?: string; textRevision: number; point: Point; label: string; color: string; boxWidth: number; equation: boolean; fontSize: number; }
interface Slide { id: string; title: string; hasImage: boolean; }
type TeacherView = '' | ClassroomView | 'activities' | 'activity-split';
type ParticipationKind = 'hand' | 'help';
interface ParticipationRequest { id: string; kind: ParticipationKind; studentName: string; }
interface Board {
  revision: number;
  subject: string;
  instructor: boolean;
  instructorId: string;
  meetingUrl: string;
  start: number;
  end: number;
  sikaiVideo: boolean;
  teacherView?: TeacherView;
  teacherSlideId?: string;
  participation?: ParticipationRequest[];
  slides: Slide[];
  marks: (Omit<Mark, 'points'> & { points: string })[];
  erasures?: { markId: string; gestureId: string; points: string; radius?: number }[];
  notes?: StickyNote[];
  supportsFlowPreviews?: boolean;
  supportsActivityWidgets?: boolean;
  supportsMathWidgets?: boolean;
  supportsGeometryWidgets?: boolean;
  supportsExpandedMathWidgets?: boolean;
  supportsAlgebraWidgets?: boolean;
  supportsAdvancedMathWidgets?: boolean;
  mathsAudience?: MathAudience;
  mathsShowAll?: boolean;
  supportsCalculatorPreviews?: boolean;
  supportsHistogram?: boolean;
  canUndoClear?: boolean;
}

@Component({
  standalone: true,
  imports: [RouterLink, WhiteboardNoteComponent, ThemeIconComponent, ClassroomVideoComponent, WhiteboardCalculatorComponent, AssignmentEquationComponent, EquationKeypadComponent, LiveClassActivitiesComponent, WhiteboardDrawingToolsComponent],
  templateUrl: './whiteboard.component.html',
  styleUrl: './whiteboard.component.css',
})
export class WhiteboardComponent {
  readonly language = inject(LanguageService);
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly live = inject(LiveClassesService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly slotId = this.route.snapshot.paramMap.get('slotId')!;
  private readonly resource = '/live-classes/slots/' + encodeURIComponent(this.slotId) + '/whiteboard';
  readonly blank: Slide = { id: 'blank', title: 'Whiteboard', hasImage: false };
  readonly selected = signal<Slide>(this.blank);
  readonly board = signal<Board | null>(null);
  readonly image = signal('');
  readonly now = signal(Date.now());
  readonly tool = signal<Tool | 'eraser' | 'equation'>('pen');
  readonly shapes: readonly { tool: Shape; label: string; glyph: string }[] = [
    { tool: 'line', label: 'Line', glyph: '╱' },
    { tool: 'rectangle', label: 'Rectangle', glyph: '▭' },
    { tool: 'ellipse', label: 'Ellipse', glyph: '⬭' },
    { tool: 'circle', label: 'Circle', glyph: '○' },
    { tool: 'arrow', label: 'Arrow', glyph: '↗' },
  ];
  readonly activeShape = computed(() => this.shapes.find(shape => shape.tool === this.tool())?.tool ?? '');
  readonly insertTools = [
    { kind: 'table', label: 'Table', icon: 'table' },
    { kind: 'graph', label: 'Bar graph', icon: 'bar-graph' },
    { kind: 'histogram', label: 'Histogram', icon: 'histogram' },
    { kind: 'pie', label: 'Pie chart', icon: 'pie' },
    { kind: 'flowchart', label: 'Flowchart', icon: 'flowchart' },
    { kind: 'timer', label: 'Countdown timer', icon: 'timer' },
  ] as const;
  readonly mathsAudiences = MATH_AUDIENCES;
  readonly mathsAudience = computed(() => this.board()?.mathsAudience ?? 'all');
  readonly mathsAudienceLabel = computed(() => MATH_AUDIENCES.find(item => item.value === this.mathsAudience())?.label ?? 'All grades');
  readonly mathsShowAll = computed(() => !!this.board()?.mathsShowAll);
  readonly earlyMaths = computed(() => this.mathsShowAll() ? [] : earlyMathTools(this.mathsAudience()));
  readonly mathSearch = signal('');
  readonly visibleMaths = computed(() => {
    const grade = this.mathsShowAll() ? MATH_AUDIENCES[0]
      : MATH_AUDIENCES.find(item => item.value === this.mathsAudience()) ?? MATH_AUDIENCES[0];
    const query = this.mathSearch().trim().toLowerCase();
    return MATH_SECTIONS.map((label, section) => ({
      label, section, tools: MATH_WIDGETS.filter(tool => tool.section === section &&
        tool.grades[0] <= grade.max && tool.grades[1] >= grade.min &&
        (!query || tool.label.toLowerCase().includes(query) ||
          (tool.kind === 'bar-pie-charts' && 'bar graph pie chart'.includes(query)))),
    })).filter(group => group.tools.length);
  });
  readonly strokeStyles = [
    { value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' },
  ] as const;
  readonly penTips = [
    { width: 2, label: 'Fine' }, { width: 4, label: 'Medium' }, { width: 8, label: 'Bold' },
  ] as const;
  readonly strokeStyle = signal<StrokeStyle>('solid');
  readonly penWidth = signal<number>(4);
  readonly color = signal('#004c45');
  readonly gridDrawingSettings = computed<DrawingSettings>(() => {
    const tool = this.tool();
    return { tool: tool === 'equation' ? 'text' : tool, color: this.color(), strokeStyle: this.strokeStyle(),
      width: tool === 'pen' ? this.penWidth() : tool === 'highlighter' ? 10 : 3 };
  });
  readonly answer = signal<TextAnswer | null>(null);
  readonly textSize = signal(24);
  private readonly textSizes = [16, 20, 24, 32, 40, 48];
  readonly currentTextSize = computed(() => this.answer()?.fontSize ?? this.textSize());
  private readonly liveAnswerInput = viewChild<ElementRef<HTMLTextAreaElement>>('liveAnswerInput');
  private answerDrag?: { id: number; kind: 'move' | 'resize'; startX: number; startY: number; answer: TextAnswer };
  readonly draft = signal<Drawing | null>(null);
  readonly eraserRadius = signal(15);
  readonly eraserStrokeRadius = signal(15);
  readonly eraserCursor = signal<Point | null>(null);
  readonly eraserStroke = signal<Point[]>([]);
  readonly layer = signal('all');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly syncError = signal('');
  readonly title = signal('');
  private revision = -1;
  private requestId = 0;
  private pendingRead = false;
  private pendingNoteWrites = 0;
  private noteWrites = Promise.resolve();
  private pointer: number | undefined;
  readonly userId = computed(() => this.auth.user()?.id);
  readonly slides = computed(() => [this.blank, ...(this.board()?.slides ?? [])]);
  readonly notes = computed(() => this.board()?.notes ?? []);
  readonly flowPreviews = signal<Partial<Record<string, FlowPreview>>>({});
  private localFlowPreview: FlowPreview | null = null;
  private previewRequestPending = false;
  readonly marks = computed<Mark[]>(() => this.board()?.marks.map(mark => ({
    ...mark, points: JSON.parse(mark.points) as Point[],
  })) ?? []);
  readonly participants = computed(() => Array.from(new Map(this.marks().map(mark => [mark.authorId, mark.authorName]))));
  readonly visibleMarks = computed(() => this.marks().filter(mark =>
    this.layer() === 'all' || mark.authorId === this.layer()));
  readonly drawings = computed(() => {
    const draft = this.draft();
    return draft ? [...this.visibleMarks(), { ...draft, id: 'draft', authorId: '', authorName: 'You' }] : this.visibleMarks();
  });
  readonly lastOwnMark = computed(() => this.marks().filter(mark => mark.authorId === this.userId()).at(-1));
  readonly masks = computed(() => {
    const masks = new Map<string, { path: string; radius: number }[]>();
    for (const erasure of this.board()?.erasures ?? []) {
      const paths = masks.get(erasure.markId) ?? [];
      paths.push({ path: this.strokePath(JSON.parse(erasure.points) as Point[]), radius: erasure.radius ?? 15 });
      masks.set(erasure.markId, paths);
    }
    return masks;
  });
  readonly eraserPreview = computed(() => {
    const points = this.eraserStroke();
    return points.length ? this.strokePath(points) : null;
  });
  readonly meetingLink = computed(() => {
    const board = this.board();
    const now = this.now();
    return board && now < board.end && (board.instructor || now >= board.start - LIVE_CLASS_JOIN_LEAD_MS) &&
      safeMeetingUrl(board.meetingUrl) ? board.meetingUrl : '';
  });
  readonly videoOpen = computed(() => {
    const board = this.board(), now = this.now();
    return !!board?.sikaiVideo && now >= board.start - LIVE_CLASS_JOIN_LEAD_MS && now < board.end;
  });
  readonly whiteboardOpen = computed(() => {
    const room = this.board();
    const now = this.now();
    return !!room && (isCurrentLiveSlot(room, now) || latestCompletedSlotId(this.live.state(), now) === this.slotId);
  });
  readonly slidesOpen = signal(false);
  readonly activityView = signal<'split' | 'activity'>('split');
  private readonly activityPanel = viewChild(LiveClassActivitiesComponent);
  readonly followingTeacher = signal(true);
  readonly sharingView = signal(false);
  readonly sharedViewError = signal('');
  readonly teacherViewAvailable = computed(() => {
    const room = this.board();
    return !!room && room.teacherView !== undefined && room.start <= this.now() && this.now() < room.end;
  });
  readonly followingSharedView = computed(() => this.teacherViewAvailable() && this.followingTeacher() && !!this.board()?.teacherView);
  readonly participationAvailable = computed(() => {
    const room = this.board();
    return !!room?.participation && room.start <= this.now() && this.now() < room.end;
  });
  readonly participationBusy = signal(false);
  readonly participationError = signal('');
  private lastFollowedView = '';
  private lastQueuedView = '';
  private viewWrite = Promise.resolve();
  readonly activityBoardShare = signal(65);
  readonly calculatorOpen = signal(false);
  readonly calculatorMode = signal<'standard' | 'scientific'>('standard');
  readonly sharedCalculator = signal<CalculatorPreview | null>(null);
  private localCalculator: CalculatorPreview | null = null;
  readonly mathsOpen = signal(false);
  readonly boardSidebarOpen = computed(() => this.mathsOpen() || this.calculatorOpen() || !!this.sharedCalculator());
  readonly calculatorSharingAvailable = computed(() => {
    const room = this.board();
    const now = this.now();
    return !!room?.instructor && !!room.supportsCalculatorPreviews && room.start <= now && now < room.end;
  });
  readonly calculatorSharingUnavailable = computed(() => {
    const room = this.board();
    if (!room?.instructor || this.calculatorSharingAvailable()) return '';
    return room.supportsCalculatorPreviews ? 'Sharing is available during a live class.' : 'Restart the backend to enable sharing.';
  });
  readonly wideClassroom = signal(window.matchMedia('(min-width: 920px)').matches);
  private readonly requestedView = signal<ClassroomView>('whiteboard');
  private selectedViewManually = false;
  readonly boardShare = signal(52);
  readonly videoFirst = signal(false);
  readonly classroomView = computed<ClassroomView>(() => {
    if (!this.whiteboardOpen()) return 'presentation';
    const view = this.requestedView();
    return view === 'split' && !this.wideClassroom() ? 'whiteboard' : view;
  });
  private splitPointer?: number;
  private activityPointer?: number;

  startActivityResize(event: PointerEvent, divider: HTMLElement): void {
    if (event.button !== 0 || this.activityPointer !== undefined) return;
    event.preventDefault();
    divider.focus();
    divider.setPointerCapture(event.pointerId);
    this.activityPointer = event.pointerId;
  }

  resizeActivity(event: PointerEvent, layout: HTMLElement): void {
    if (event.pointerId !== this.activityPointer) return;
    const bounds = layout.getBoundingClientRect();
    if (bounds.width) this.setActivityShare((event.clientX - bounds.left) / bounds.width * 100);
  }

  stopActivityResize(event: PointerEvent): void {
    if (event.pointerId === this.activityPointer) this.activityPointer = undefined;
  }

  keyboardActivityResize(event: KeyboardEvent): void {
    const offset = event.key === 'ArrowLeft' ? -3 : event.key === 'ArrowRight' ? 3 : 0;
    if (!offset) return;
    event.preventDefault();
    this.setActivityShare(this.activityBoardShare() + offset);
  }

  private setActivityShare(share: number): void {
    this.activityBoardShare.set(Math.round(Math.min(72, Math.max(43, share))));
  }

  constructor() {
    this.restoreSplitPreference();
    void this.refresh(true);
    effect(() => {
      if (!this.sharingView() || !this.teacherViewAvailable()) return;
      const classroom = this.classroomView();
      const activity = this.activityPanel()?.open();
      const view = classroom === 'whiteboard' && activity
        ? this.activityView() === 'activity' ? 'activities' : 'activity-split'
        : classroom;
      this.publishTeacherView(view, this.selected().id);
    });
    effect(() => {
      const room = this.board();
      const activities = this.activityPanel();
      if (!this.followingSharedView() || room?.instructor || !room?.teacherView || !activities) {
        this.lastFollowedView = '';
        return;
      }
      if (this.busy()) return;
      const key = room.teacherView + ':' + room.teacherSlideId;
      if (key === this.lastFollowedView) return;
      untracked(() => {
        if (this.answer() || this.draft() || this.pointer !== undefined) {
          this.followingTeacher.set(false);
          return;
        }
        this.lastFollowedView = key;
        const view = room.teacherView;
        const activity = view === 'activities' || view === 'activity-split';
        this.requestedView.set(view === 'presentation' || view === 'split' ? view : 'whiteboard');
        if (activity) this.activityView.set(view === 'activities' ? 'activity' : 'split');
        activities.setOpen(activity);
        const slide = room.slides.find(item => item.id === room.teacherSlideId) ?? this.blank;
        if (this.selected().id !== slide.id) void this.select(slide, false);
      });
    });
    const timer = window.setInterval(() => {
      this.now.set(Date.now());
      if (!document.hidden && !this.busy()) void this.refresh();
    }, 2000);
    const previewTimer = window.setInterval(() => void this.syncClassroomPreviews(), 450);
    const viewport = window.matchMedia('(min-width: 920px)');
    const onResize = (event: MediaQueryListEvent) => this.wideClassroom.set(event.matches);
    viewport.addEventListener('change', onResize);
    inject(DestroyRef).onDestroy(() => {
      window.clearInterval(timer);
      window.clearInterval(previewTimer);
      viewport.removeEventListener('change', onResize);
      this.requestId++;
    });
  }

  setFlowPreview(noteId: string, preview: FlowPreview | null): void {
    if (preview || this.localFlowPreview?.noteId === noteId) this.localFlowPreview = preview;
  }

  setCalculatorPreview(preview: CalculatorPreview | null): void {
    this.localCalculator = preview;
  }

  private async syncClassroomPreviews(): Promise<void> {
    const notes = this.notes();
    const room = this.board();
    if (!room?.supportsFlowPreviews || this.now() < room.start || this.now() >= room.end ||
      !this.whiteboardOpen() || (!room.supportsCalculatorPreviews && !notes.some(note => note.kind === 'flowchart'))) {
      if (Object.keys(this.flowPreviews()).length) this.flowPreviews.set({});
      if (this.sharedCalculator()) this.sharedCalculator.set(null);
      return;
    }
    if (this.previewRequestPending || document.hidden) return;
    const slideId = this.selected().id;
    const local = this.localFlowPreview;
    this.previewRequestPending = true;
    try {
      const payload = { slideId, preview: local && notes.some(note => note.id === local.noteId) ? local : null };
      const result = room.supportsCalculatorPreviews
        ? await this.api.request<{ flows: FlowPreview[]; calculator: CalculatorPreview | null }>(
            'POST', this.resource + '/classroom-previews', {
              ...payload, calculator: room.instructor && this.calculatorOpen() &&
                (!this.videoOpen() || this.classroomView() !== 'presentation') ? this.localCalculator : null,
            })
        : { flows: await this.api.request<FlowPreview[]>('POST', this.resource + '/flow-previews', payload), calculator: null };
      this.sharedCalculator.set(result.calculator);
      if (this.selected().id === slideId) {
        this.flowPreviews.set(Object.fromEntries(result.flows.map(preview => [preview.noteId, preview])));
      }
    } catch {
      this.flowPreviews.set({});
      this.sharedCalculator.set(null);
    } finally {
      this.previewRequestPending = false;
    }
  }

  selectView(view: ClassroomView): void {
    this.pauseFollowing();
    this.selectedViewManually = true;
    this.requestedView.set(view);
    if (view === 'split') this.slidesOpen.set(false);
  }

  onShareChanged(sharing: boolean): void {
    if (!this.board()?.instructor && this.followingSharedView()) return;
    if (!this.selectedViewManually) this.requestedView.set(sharing ? 'presentation' : 'whiteboard');
  }

  pauseFollowing(): void {
    if (!this.board()?.instructor && this.teacherViewAvailable()) this.followingTeacher.set(false);
  }

  selectActivityView(view: 'whiteboard' | 'split' | 'activity', activities: LiveClassActivitiesComponent): void {
    this.pauseFollowing();
    if (view !== 'whiteboard') this.activityView.set(view);
    activities.setOpen(view !== 'whiteboard');
  }

  stopSharingView(): void {
    this.sharingView.set(false);
    this.publishTeacherView('', this.blank.id);
  }

  async requestParticipation(kind: ParticipationKind, current?: ParticipationRequest): Promise<void> {
    if (current?.kind === kind) {
      await this.handleParticipation(current);
    } else {
      await this.changeParticipation('PUT', '', {kind});
    }
  }

  async handleParticipation(request: ParticipationRequest): Promise<void> {
    await this.changeParticipation('DELETE', '/' + encodeURIComponent(request.id));
  }

  private async changeParticipation(method: 'PUT' | 'DELETE', suffix = '', input?: {kind: ParticipationKind}): Promise<void> {
    if (this.participationBusy() || !this.participationAvailable()) return;
    this.participationBusy.set(true);
    this.participationError.set('');
    try {
      await this.api.request(method, this.resource + '/participation' + suffix, input);
      await this.refresh(true);
    } catch (error) {
      this.participationError.set(this.message(error));
    } finally {
      this.participationBusy.set(false);
    }
  }

  private publishTeacherView(view: TeacherView, slideId: string): void {
    const key = view + ':' + slideId;
    if (key === this.lastQueuedView) return;
    this.lastQueuedView = key;
    this.viewWrite = this.viewWrite.then(async () => {
      if (key !== this.lastQueuedView) return;
      this.sharedViewError.set('');
      try {
        await this.api.request('PUT', this.resource + '/teacher-view', {view, slideId});
      } catch (error) {
        if (key !== this.lastQueuedView) return;
        this.lastQueuedView = '';
        this.sharingView.set(false);
        this.sharedViewError.set(this.message(error));
      }
    });
  }

  leaveClassroom(): void {
    void this.live.refresh();
    void this.router.navigate(['/live-classes'], { queryParams: { view: 'bookings' } });
  }

  startSplit(event: PointerEvent, divider: HTMLElement): void {
    if (event.button !== 0 || this.splitPointer !== undefined) return;
    event.preventDefault();
    divider.focus();
    divider.setPointerCapture(event.pointerId);
    this.splitPointer = event.pointerId;
  }

  resizeSplit(event: PointerEvent, layout: HTMLElement): void {
    if (event.pointerId !== this.splitPointer) return;
    const bounds = layout.getBoundingClientRect();
    if (bounds.width) {
      const position = (event.clientX - bounds.left) / bounds.width * 100;
      this.setBoardShare(this.videoFirst() ? 100 - position : position);
    }
  }

  finishSplit(event: PointerEvent): void {
    if (event.pointerId === this.splitPointer) {
      this.splitPointer = undefined;
      this.saveSplitPreference();
    }
  }

  keyboardSplit(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 3 : -3;
    this.setBoardShare(this.boardShare() + (this.videoFirst() ? -step : step));
    this.saveSplitPreference();
  }

  private setBoardShare(value: number): void {
    this.boardShare.set(Math.max(30, Math.min(70, Math.round(value))));
  }

  swapPanels(): void {
    this.videoFirst.update(first => !first);
    this.saveSplitPreference();
  }

  private saveSplitPreference(): void {
    try {
      localStorage.setItem('sikai.classroom.split', JSON.stringify({ boardShare: this.boardShare(), videoFirst: this.videoFirst() }));
    } catch { /* The layout still works without local storage. */ }
  }

  private restoreSplitPreference(): void {
    try {
      const preference = JSON.parse(localStorage.getItem('sikai.classroom.split') ?? 'null');
      if (!preference) return;
      if (typeof preference.videoFirst === 'boolean') this.videoFirst.set(preference.videoFirst);
      if (typeof preference.boardShare === 'number' && Number.isFinite(preference.boardShare)) {
        this.boardShare.set(Math.max(30, Math.min(70, Math.round(preference.boardShare))));
      }
    } catch { /* Keep the default layout. */ }
  }

  private async refresh(force = false): Promise<void> {
    if (this.pendingRead && !force) return;
    const id = ++this.requestId;
    const slide = this.selected().id;
    this.pendingRead = true;
    try {
      const result = await this.api.request<Board | { unchanged: true }>('GET',
        this.resource + '?slideId=' + encodeURIComponent(slide) + '&revision=' + (force ? -1 : this.revision));
      if (id !== this.requestId || (!force && this.pendingNoteWrites)) return;
      this.syncError.set('');
      if ('unchanged' in result) return;
      this.revision = result.revision;
      this.board.set(result);
      if (this.layer() !== 'all' && !result.marks.some(mark => mark.authorId === this.layer())) this.layer.set('all');
    } catch (error) {
      if (id !== this.requestId) return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        this.revision = -1;
        this.board.set(null);
        this.image.set('');
      }
      const missingEndpoint = error instanceof ApiError && error.status === 404 && error.message === 'Endpoint not found';
      this.syncError.set(missingEndpoint
        ? 'The running Sikai backend does not include the whiteboard. Restart it with the current code, then refresh this page.'
        : this.message(error));
    } finally {
      if (id === this.requestId) this.pendingRead = false;
    }
  }

  async select(slide: Slide, manual = true): Promise<void> {
    if (this.answer() && !window.confirm('Discard the open answer before changing slides?')) return;
    if (manual) this.pauseFollowing();
    this.answer.set(null);
    this.localFlowPreview = null;
    this.flowPreviews.set({});
    this.cancelStroke();
    this.selected.set(slide);
    this.layer.set('all');
    this.image.set('');
    this.board.update(board => board && { ...board, marks: [], erasures: [], notes: [] });
    await Promise.all([this.refresh(true), this.loadImage(slide)]);
  }

  private async loadImage(slide: Slide): Promise<void> {
    if (!slide.hasImage) return;
    try {
      const { image } = await this.api.request<{ image: string }>('GET', this.resource + '/slides/' + encodeURIComponent(slide.id));
      if (this.selected().id === slide.id) this.image.set(image);
    } catch (error) {
      if (this.selected().id === slide.id) this.error.set(this.message(error));
    }
  }

  setTool(tool: Tool | 'eraser' | 'equation'): void {
    this.cancelStroke();
    this.tool.set(tool);
    if (tool !== 'eraser') this.color.set(tool === 'highlighter' ? '#ffd34e' : '#004c45');
  }

  selectShape(value: string): void {
    const shape = this.shapes.find(option => option.tool === value);
    if (shape) this.setTool(shape.tool);
  }

  startStroke(event: PointerEvent, surface: Element): void {
    const tool = this.tool();
    if (event.button !== 0 || this.busy() || this.pointer !== undefined || this.answer()) return;
    const point = this.point(event, surface);
    if (tool === 'eraser') {
      this.pointer = event.pointerId;
      surface.setPointerCapture(event.pointerId);
      this.eraserCursor.set(point);
      this.eraserStrokeRadius.set(this.eraserRadius());
      this.eraserStroke.set([point]);
      return;
    }
    if (tool === 'text' || tool === 'equation') {
      event.preventDefault();
      const id = (event.target as Element).closest('[data-live-answer]')?.getAttribute('data-live-answer');
      const mark = id ? this.marks().find(candidate => candidate.id === id) : undefined;
      if (mark && mark.authorId !== this.userId()) return;
      const boxWidth = mark?.boxWidth ?? .35;
      this.answer.set({ id: mark?.id, textRevision: mark?.textRevision ?? 0, boxWidth,
        point: this.answerPosition(mark?.points[0] ?? point, boxWidth), color: mark?.color ?? this.color(),
        label: mark?.label ?? '', equation: mark?.equation ?? tool === 'equation',
        fontSize: mark?.fontSize ?? this.textSize() });
      requestAnimationFrame(() => this.liveAnswerInput()?.nativeElement.focus());
      return;
    }
    this.pointer = event.pointerId;
    surface.setPointerCapture(event.pointerId);
    this.draft.set({
      tool, color: this.color(), points: [point], label: '',
      strokeStyle: this.isShape(tool) ? this.strokeStyle() : 'solid',
      strokeWidth: tool === 'pen' ? this.penWidth() : tool === 'highlighter' ? 20 : 4,
    });
  }

  moveStroke(event: PointerEvent, surface: Element): void {
    if (this.tool() === 'eraser') {
      const point = this.point(event, surface);
      this.eraserCursor.set(point);
      if (this.pointer === event.pointerId) this.eraserStroke.update(points => this.extendStroke(points, point));
      return;
    }
    const draft = this.draft();
    if (this.pointer !== event.pointerId || !draft) return;
    const point = this.point(event, surface);
    if (this.isShape(draft.tool)) {
      this.draft.set({ ...draft, points: [draft.points[0], point] });
      return;
    }
    this.draft.set({ ...draft, points: this.extendStroke(draft.points, point) });
  }

  finishStroke(event: PointerEvent, surface: Element): void {
    if (this.pointer !== event.pointerId) return;
    if (this.tool() === 'eraser') {
      const points = this.extendStroke(this.eraserStroke(), this.point(event, surface));
      const radius = this.eraserStrokeRadius();
      this.pointer = undefined;
      this.eraserStroke.set(points);
      void this.saveErasure(surface, points, radius).finally(() => this.eraserStroke.set([]));
      return;
    }
    const draft = this.draft();
    this.cancelStroke();
    if (!draft) return;
    const point = this.point(event, surface);
    if (this.isShape(draft.tool)) {
      const start = draft.points[0];
      if (Math.hypot(point.x - start.x, point.y - start.y) >= 0.002) {
        void this.save({ ...draft, points: [start, point] });
      }
      return;
    }
    const last = draft.points.at(-1)!;
    const points = point.x === last.x && point.y === last.y ? draft.points : [...draft.points, point];
    void this.save({ ...draft, points });
  }

  cancelStroke(): void {
    this.pointer = undefined;
    this.draft.set(null);
    this.eraserStroke.set([]);
  }

  cancelPointer(event: PointerEvent): void {
    if (this.pointer === event.pointerId) this.cancelStroke();
  }

  private extendStroke(points: Point[], point: Point): Point[] {
    const last = points.at(-1);
    if (last && Math.hypot(point.x - last.x, point.y - last.y) < 0.002) return points;
    const retained = points.length >= 179 ? points.filter((_, index) => index % 2 === 0) : points;
    return [...retained, point];
  }

  resizeEraser(event: WheelEvent, surface: Element): void {
    if (this.tool() !== 'eraser' || !event.deltaY || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (this.pointer !== undefined) return;
    this.eraserRadius.update(radius => Math.min(30, Math.max(6, radius - Math.sign(event.deltaY) * 3)));
    this.eraserCursor.set(this.point(event, surface));
  }

  private point(event: MouseEvent, surface: Element): Point {
    const rect = surface.getBoundingClientRect();
    const normalize = (value: number) => Number(Math.min(1, Math.max(0, value)).toFixed(4));
    return { x: normalize((event.clientX - rect.x) / rect.width), y: normalize((event.clientY - rect.y) / rect.height) };
  }

  private isShape(tool: Tool): tool is Shape {
    return this.shapes.some(shape => shape.tool === tool);
  }

  outline(mark: Drawing): string {
    return drawingOutline(mark.tool, mark.points, 1000, 562);
  }

  private strokePath(points: Point[]): string {
    return drawingOutline('pen', points, 1000, 562);
  }

  width(mark: Drawing): number {
    return mark.strokeWidth ?? (mark.tool === 'highlighter' ? 20 : 4);
  }

  dashArray(mark: Drawing): string | null {
    const width = this.width(mark);
    if (mark.strokeStyle === 'dashed') return `${width * 3} ${width * 2}`;
    if (mark.strokeStyle === 'dotted') return `0.1 ${width * 2.25}`;
    return null;
  }

  private async save(drawing: Drawing): Promise<void> {
    const slideId = this.selected().id;
    await this.write(async () => {
      await this.api.request('POST', this.resource + '/marks', { slideId, ...drawing });
    });
  }

  editAnswer(label: string): void {
    this.answer.update(answer => answer && { ...answer, label });
  }

  stepTextSize(direction: -1 | 1): void {
    const sizes = direction === 1 ? this.textSizes : [...this.textSizes].reverse();
    const current = this.currentTextSize();
    const fontSize = sizes.find(size => direction === 1 ? size > current : size < current);
    if (fontSize === undefined || this.busy()) return;
    this.textSize.set(fontSize);
    this.answer.update(answer => answer && { ...answer, fontSize });
  }

  async applyAnswer(event: Event): Promise<void> {
    event.preventDefault();
    const answer = this.answer();
    if (!answer?.label.trim() || this.answerDrag) return;
    if (answer.equation && answer.label.includes('□')) {
      selectEquationBlank(this.liveAnswerInput()?.nativeElement);
      return;
    }
    const slideId = this.selected().id;
    await this.write(async () => {
      const { id, point, label, color, boxWidth, textRevision, equation, fontSize } = answer;
      if (id) {
        await this.api.request('PATCH', this.resource + '/marks/' + encodeURIComponent(id) + '/text',
          { point, label, color, boxWidth, textRevision, equation, fontSize });
      } else {
        await this.api.request('POST', this.resource + '/marks',
          { slideId, tool: 'text', points: [point], label, color, boxWidth, equation, fontSize });
      }
      this.answer.set(null);
    });
  }

  startAnswerDrag(event: PointerEvent, kind: 'move' | 'resize'): void {
    const answer = this.answer();
    if (!answer || this.busy() || this.answerDrag || event.button !== 0) return;
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.answerDrag = { id: event.pointerId, kind, startX: event.clientX, startY: event.clientY, answer };
  }

  moveAnswerDrag(event: PointerEvent, surface: Element): void {
    const drag = this.answerDrag;
    if (!drag || drag.id !== event.pointerId) return;
    const rect = surface.getBoundingClientRect();
    this.adjustAnswer(drag.answer, drag.kind, (event.clientX - drag.startX) / rect.width, (event.clientY - drag.startY) / rect.height);
  }

  endAnswerDrag(event: PointerEvent): void {
    if (event.pointerId === this.answerDrag?.id) this.answerDrag = undefined;
  }

  nudgeAnswer(event: KeyboardEvent, kind: 'move' | 'resize'): void {
    const answer = this.answer();
    const x = event.key === 'ArrowLeft' ? -.01 : event.key === 'ArrowRight' ? .01 : 0;
    const y = event.key === 'ArrowUp' ? -.01 : event.key === 'ArrowDown' ? .01 : 0;
    if (!answer || this.busy() || (!x && (!y || kind === 'resize'))) return;
    event.preventDefault();
    this.adjustAnswer(answer, kind, x, y);
  }

  private adjustAnswer(answer: TextAnswer, kind: 'move' | 'resize', x: number, y: number): void {
    if (kind === 'resize') {
      const boxWidth = Math.max(.15, Math.min(.85, 1 - answer.point.x, Math.round((answer.boxWidth + x) * 10000) / 10000));
      this.answer.update(current => current && { ...current, boxWidth });
    } else {
      const point = this.answerPosition({ x: answer.point.x + x, y: answer.point.y + y }, answer.boxWidth);
      this.answer.update(current => current && { ...current, point });
    }
  }

  private answerPosition(point: Point, width: number): Point {
    return { x: Math.max(0, Math.min(1 - width, point.x)), y: Math.max(0, Math.min(.94, point.y)) };
  }

  traceMathLine(points: Point[]): void {
    void this.save({ tool: 'line', points, color: this.color(), label: '', strokeStyle: this.strokeStyle(), strokeWidth: 4 });
  }

  async undo(): Promise<void> {
    const mark = this.lastOwnMark();
    if (mark) await this.removeMark(mark.id);
  }

  async clearPage(everyone: boolean): Promise<void> {
    if (!this.board()?.instructor || this.busy()) return;
    if (everyone && !window.confirm('Clear everyone’s marks and objects on this page? You can undo the latest clear.')) return;
    const page = encodeURIComponent(this.selected().id);
    await this.write(async () => {
      await this.api.request('POST', this.resource + '/pages/' + page + '/clear?everyone=' + everyone);
    });
  }

  async undoClear(): Promise<void> {
    if (!this.board()?.instructor || !this.board()?.canUndoClear) return;
    const page = encodeURIComponent(this.selected().id);
    await this.write(async () => {
      await this.api.request('POST', this.resource + '/pages/' + page + '/undo-clear');
    });
  }

  private async saveErasure(surface: Element, points: Point[], radius: number): Promise<void> {
    const marks = Array.from(surface.querySelectorAll<SVGGraphicsElement>('[data-erase-id]'));
    const ids = marks.filter(mark => {
      const box = mark.getBBox();
      const padding = radius + 10;
      return points.some((point, index) => {
        const previous = points[Math.max(0, index - 1)];
        return Math.min(point.x, previous.x) * 1000 <= box.x + box.width + padding
          && Math.max(point.x, previous.x) * 1000 >= box.x - padding
          && Math.min(point.y, previous.y) * 562 <= box.y + box.height + padding
          && Math.max(point.y, previous.y) * 562 >= box.y - padding;
      });
    }).map(mark => mark.getAttribute('data-erase-id'));
    if (!ids.length) return;
    const slideId = this.selected().id;
    await this.write(async () => {
      await this.api.request('POST', this.resource + '/erasures', { slideId, markIds: ids, points, radius });
    });
  }

  private async removeMark(id: string): Promise<void> {
    await this.write(async () => { await this.api.request('DELETE', this.resource + '/marks/' + id); });
  }

  addNote(color: StickyNote['color'], kind: NoteKind = 'sticky', histogram = false, widget?: 'pie' | 'timer' | MathWidget): void {
    const slideId = this.selected().id;
    this.queueNoteWrite(async () => {
      await this.api.request('POST', this.resource + '/notes', { slideId, color, kind, histogram, widget });
    });
  }

  changeNote(id: string, patch: NotePatch): void {
    this.board.update(board => board && {
      ...board,
      notes: board.notes?.map(note => note.id === id
        ? { ...note, ...patch.bounds, text: patch.text ?? note.text }
        : note),
    });
    this.queueNoteWrite(async () => {
      await this.api.request('PATCH', this.resource + '/notes/' + id, patch);
    });
  }

  addSelectedNote(select: HTMLSelectElement): void {
    const color = select.value;
    if (color === 'yellow' || color === 'pink') this.addNote(color);
    select.value = '';
  }

  closeToolbarMenu(menu: HTMLDetailsElement, trigger: HTMLElement): void {
    trigger.focus();
    menu.open = false;
  }

  insertMathTool(kind: MathWidget): void {
    const room = this.board();
    const existing = kind === 'number-line' || kind === 'fraction-bars' || kind === 'ten-frame' || kind === 'coordinate-grid';
    const section = MATH_WIDGETS.find(tool => tool.kind === kind)?.section ?? 0;
    const supported = section >= 6 ? room?.supportsAdvancedMathWidgets
      : section >= 4 && kind !== 'coordinate-grid' ? room?.supportsAlgebraWidgets : existing ? room?.supportsMathWidgets
      : kind === 'ruler' || kind === '2d-shapes' ? room?.supportsGeometryWidgets : room?.supportsExpandedMathWidgets;
    if (supported) this.addNote('yellow', 'graph', false, kind);
    else this.error.set('Restart the Sikai backend with the current code, then reload to use Maths tools.');
  }

  updateMathsAudience(value: string): void {
    const audience = MATH_AUDIENCES.find(item => item.value === value);
    if (audience) this.updateMathsMenu(audience.value, false);
  }

  toggleMathsOverride(): void {
    this.updateMathsMenu(this.mathsAudience(), !this.mathsShowAll());
  }

  private updateMathsMenu(audience: MathAudience, showAll: boolean): void {
    const room = this.board();
    if (!room?.instructor || !room.mathsAudience) return;
    this.mathSearch.set('');
    void this.write(async () => {
      await this.api.request('PATCH', this.resource + '/maths-menu', { audience, showAll });
    });
  }

  openScientificCalculator(): void {
    this.calculatorMode.set('scientific');
    this.calculatorOpen.set(true);
  }

  insertLearningTool(kind: typeof this.insertTools[number]['kind']): void {
    const widget = kind === 'pie' || kind === 'timer' ? kind : undefined;
    if (!this.board()?.supportsHistogram || (widget && !this.board()?.supportsActivityWidgets)) {
      this.error.set('Restart the Sikai backend with the current code, then reload this page to use the Insert tools.');
      return;
    }
    if (kind === 'pie' || kind === 'timer' || kind === 'histogram') {
      this.addNote('yellow', 'graph', kind === 'histogram', widget);
    } else {
      this.addNote('yellow', kind);
    }
  }

  deleteNote(id: string): void {
    this.queueNoteWrite(async () => {
      await this.api.request('DELETE', this.resource + '/notes/' + id);
    });
  }

  private queueNoteWrite(action: () => Promise<void>): void {
    this.pendingNoteWrites++;
    this.error.set('');
    this.noteWrites = this.noteWrites.then(action).catch(error => {
      this.error.set(this.message(error));
    }).finally(async () => {
      this.pendingNoteWrites--;
      if (!this.pendingNoteWrites) await this.refresh(true);
    });
  }

  async addSlide(file?: File): Promise<void> {
    const title = this.title().trim() || file?.name.replace(/\.[^.]+$/, '').slice(0, 100) || 'Blank slide';
    await this.write(async () => {
      if (file && (file.size > 2_000_000 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
        throw new Error('Choose a PNG, JPEG or WebP image under 2 MB.');
      }
      const image = file ? await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Unable to read the slide image.'));
        reader.readAsDataURL(file);
      }) : '';
      const data = await this.api.request<{ id: string }>('POST', this.resource + '/slides', { title, image });
      this.title.set('');
      await this.select({ id: data.id, title, hasImage: !!image });
    }, false);
  }

  private async write(action: () => Promise<void>, refresh = true): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
      if (refresh) await this.refresh(true);
    } catch (error) {
      this.error.set(this.message(error));
    } finally {
      this.busy.set(false);
    }
  }

  private message(error: unknown): string {
    if (error instanceof ApiError && error.status === 400 && error.message.includes('"pen|highlighter|text"')) {
      return 'The running Sikai backend is using the original whiteboard tools. Restart it with the current code to draw shapes.';
    }
    return error instanceof Error ? error.message : 'Unable to update the whiteboard.';
  }
}
