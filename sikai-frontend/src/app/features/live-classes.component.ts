import { LanguageService } from '../core/language.service';
import { Component, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { CurrencyPipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { CATEGORY_NAMES } from '../core/categories';
import { LiveClassesService } from '../core/live-classes.service';
import { CoursePriceComponent } from '../shared/course-price.component';
import { CourseOfferEditorComponent } from './course-offer-editor.component';
import { AdminSignOutComponent } from '../admin/admin-sign-out.component';
import { ApiService } from '../core/api.service';
import { Booking, isCurrentLiveSlot, latestCompletedSlotId, LIVE_CLASS_JOIN_LEAD_MS, LiveSlot, nextStudentClass, safeMeetingUrl, studentClassStatus } from '../core/live-classes';

interface ClassActivityResult {
  active: boolean;
  activity?: {title: string};
  summary?: {submitted: number; allCorrect: number; mostMissed: {label: string; count: number}[]};
  progress?: {studentId: string; studentName: string; state: string; correct?: number; total?: number}[];
}
interface ClassActivityReview {
  loading?: boolean;
  error?: boolean;
  result?: ClassActivityResult;
}

@Component({ standalone: true, imports: [FormsModule, RouterLink, NgTemplateOutlet, CurrencyPipe, CoursePriceComponent, CourseOfferEditorComponent, AdminSignOutComponent], templateUrl: './live-classes.component.html', styleUrl: './live-classes.component.css' })
export class LiveClassesComponent implements OnDestroy {
  readonly language = inject(LanguageService);
  readonly live = inject(LiveClassesService); readonly auth = inject(AuthService); private readonly router = inject(Router); private readonly route = inject(ActivatedRoute);
  readonly aboutPage = this.route.snapshot.data['view'] === 'profile';
  readonly adminScheduling = this.route.snapshot.data['adminScheduling'] === true;
  private readonly api = inject(ApiService);
  readonly platformSlots = signal<(LiveSlot & {teacherEmailStatus?: 'queued' | 'sent' | 'failed';teacherEmailEnabled: boolean})[]>([]);
  readonly assignableTeachers = signal<{id:string; name:string; subject:string}[]>([]);
  readonly adminScheduleError = signal('');
  readonly adminScheduleLoading = signal(false);
  readonly assignedTeacherId = signal('');
  readonly publishingTeacher = computed(() => this.adminScheduling
    ? this.assignableTeachers().find(teacher => teacher.id === this.assignedTeacherId())
    : this.myTeacher());
  readonly demoPage = this.route.snapshot.data['demoOnly'] === true;
  readonly allOfferings = this.route.snapshot.queryParamMap.get('show') === 'all';
  private readonly campaign = this.route.snapshot.queryParamMap.get('utm_campaign')?.slice(0,100);
  get fromMyCourses(): boolean { return this.route.snapshot.queryParamMap.get('from') === 'my-courses'; }
  readonly categories = CATEGORY_NAMES;
  readonly tab = signal(this.auth.isInstructor() ? 'bookings' : 'browse'); readonly query = signal(''); readonly subject = signal('All'); readonly teacherId = signal(''); readonly date = signal('');
  readonly timezone = signal(Intl.DateTimeFormat().resolvedOptions().timeZone);
  readonly timezones = [...new Set([this.timezone(), 'Asia/Kathmandu', 'UTC', 'America/Los_Angeles', 'Europe/London', 'Asia/Kolkata', 'Australia/Sydney'])];
  readonly now = signal(Date.now()); private readonly timer = setInterval(() => { this.now.set(Date.now()); }, 1000);
  readonly busy = signal(false); readonly error = signal(''); readonly notice = signal(''); readonly selectedSlot = signal(''); readonly rescheduling = signal('');
  goals = ''; start = ''; minutes = 45; capacity: number | null = 1; meetingUrl = ''; bio = ''; languages = ''; teachingSubject = 'Culture & Heritage';
  sikaiVideo = false;
  offeringType: 'regular' | 'demo' | 'paid' | 'paid-group' = 'regular';
  get publishingDemo(): boolean { return this.offeringType === 'demo'; }
  get publishingPaid(): boolean { return this.offeringType === 'paid' || this.publishingPaidGroup; }
  get publishingPaidGroup(): boolean { return this.offeringType === 'paid-group'; }
  offeringSubject = '';
  demoLevel = '';
  sessionTitle = '';
  paidTitle = '';
  paidPrice: number | null = null;
  series = false; cohortTitle = ''; sessionCount: number | null = 6;
  readonly editingSession = signal('');
  sessionStart = '';
  rosterEmails: Record<string,string> = {};
  photoUrl = '';
  readonly editingProfile = signal(false);
  readonly photoBusy = signal(false);
  messageDrafts: Record<string,string> = {};
  readonly myTeacher = computed(() => this.live.state().teachers.find(t => t.ownerId === this.auth.user()?.id));
  readonly replacingDemo = computed(() => {
    const source = this.live.state().bookings.find(booking => booking.id === this.rescheduling());
    return this.live.state().slots.find(slot => slot.id === source?.slotId)?.demoSubject ?? null;
  });
  readonly browseDemos = computed(() => !!this.replacingDemo() || (this.demoPage && !this.rescheduling()));
  readonly openDemos = computed(() => this.live.state().slots.filter(slot => !slot.closed && slot.demoSubject &&
    slot.start > this.now() && (slot.seatsRemaining ?? 1) > 0 &&
    slot.teacherId !== this.myTeacher()?.id &&
    !this.live.state().bookings.some(booking => booking.slotId === slot.id &&
      booking.studentId === this.auth.user()?.id && booking.status === 'confirmed') &&
    (this.replacingDemo() ? slot.demoSubject === this.replacingDemo() : this.subject() === 'All' || slot.demoSubject === this.subject())));
  readonly teachers = computed(() => this.live.state().teachers.filter(teacher => {
    const demos = this.browseDemos() || this.allOfferings ? this.openDemos().filter(slot => slot.teacherId === teacher.id) : [];
    const subjects = this.live.state().slots.filter(slot => slot.teacherId === teacher.id && !slot.demoSubject &&
      !slot.closed && slot.start > this.now() && (slot.seatsRemaining ?? 1) > 0).map(slot => slot.subject ?? teacher.subject);
    const matches = this.browseDemos() ? demos.length > 0 : this.subject() === 'All' || teacher.subject === this.subject() ||
      subjects.includes(this.subject()) || demos.length > 0;
    const keywords = [teacher.name,teacher.subject,teacher.languages,...subjects,...demos.map(slot => slot.demoSubject)].join(' ');
    return matches && keywords.toLowerCase().includes(this.query().trim().toLowerCase());
  }));
  readonly selectedTeacher = computed(() => {
    const selected = this.live.state().teachers.find(teacher => teacher.id === this.teacherId());
    if (!this.demoPage || this.rescheduling()) return selected;
    const matches = this.teachers();
    if (selected && matches.includes(selected)) return selected;
    const earliest = this.openDemos().filter(slot => matches.some(teacher => teacher.id === slot.teacherId))
      .reduce<LiveSlot | undefined>((first, slot) => !first || slot.start < first.start ? slot : first, undefined);
    return matches.find(teacher => teacher.id === earliest?.teacherId);
  });
  readonly availableSlots = computed(() => {
    const state = this.live.state();
    const mine = new Set(state.bookings.filter(b => b.studentId === this.auth.user()?.id && b.status === 'confirmed').map(b => b.slotId));
    const enrolledSeries = new Set(state.bookings.filter(b => b.studentId === this.auth.user()?.id)
      .map(booking => state.slots.find(slot => slot.id === booking.slotId)?.cohortId));
    return state.slots.filter(slot => !slot.closed && slot.teacherId === this.selectedTeacher()?.id && slot.start > this.now() &&
      (slot.seatsRemaining ?? 1) > 0 && !mine.has(slot.id) &&
      (this.browseDemos() ? this.openDemos().includes(slot) : slot.demoSubject
        ? this.allOfferings && this.openDemos().includes(slot)
        : this.subject() === 'All' || this.subject() === (slot.subject ?? this.selectedTeacher()?.subject)) &&
      (!this.rescheduling() || !slot.paidPrice) &&
      (!slot.cohortId || (!this.rescheduling() && !enrolledSeries.has(slot.cohortId)))).sort((a,b) => a.start - b.start);
  });
  readonly slots = computed(() => {
    const seen = new Set<string>();
    return this.availableSlots().filter(slot => {
      if (this.date() && this.dateKey(slot.start) !== this.date()) return false;
      if (!slot.cohortId) return true;
      if (seen.has(slot.cohortId)) return false;
      seen.add(slot.cohortId);
      return true;
    });
  });
  readonly activeSlot = computed(() => {
    const id = this.selectedSlot();
    const slots = this.slots();
    if (id) return slots.find(slot => slot.id === id);
    return this.demoPage && !this.rescheduling() ? slots[0] : undefined;
  });
  readonly mySlots = computed(() => this.live.state().slots.filter(s => !s.closed && !s.cohortId && s.teacherId === this.myTeacher()?.id && s.end > this.now()).sort((a,b) => a.start - b.start));
  readonly bookings = computed(() => this.live.state().bookings.filter(b => b.studentId === this.auth.user()?.id || this.live.state().slots.some(s => s.id === b.slotId && s.teacherId === this.myTeacher()?.id)).map(b => ({ booking: b, slot: this.live.state().slots.find(s => s.id === b.slotId) })).filter(row => !!row.slot).sort((a,b) => b.slot!.start - a.slot!.start));
  readonly focusedSlot = signal(this.route.snapshot.paramMap.get('slotId') ?? this.route.snapshot.queryParamMap.get('focusSlot'));
  readonly classPeriod = signal<'upcoming' | 'past'>('upcoming');
  readonly personalClasses = signal(false);
  readonly hasPersonalBookings = computed(() => this.bookings().some(row => row.booking.studentId === this.auth.user()?.id));
  readonly managingClasses = computed(() => this.auth.isInstructor() && !this.personalClasses()
    && !this.bookings().some(row => row.slot?.id === this.focusedSlot() && row.booking.studentId === this.auth.user()?.id));
  readonly classPage = signal(0);
  readonly classSubject = signal('');
  readonly classDate = signal('');
  readonly activityResults = signal<Partial<Record<string, ClassActivityReview>>>({});
  readonly classPageSize = computed(() => this.managingClasses() || this.classPeriod() === 'past' ? 10 : 5);
  readonly studentClassGroups = computed(() => {
    const focus = this.focusedSlot();
    const upcoming = this.classPeriod() === 'upcoming';
    const rows = this.bookings().filter(row => row.booking.studentId === this.auth.user()?.id &&
      (focus ? row.slot!.id === focus : upcoming === (row.slot!.end > this.now() && !row.slot!.closed && row.booking.status === 'confirmed')));
    if (upcoming && !focus) rows.sort((a,b) => a.slot!.start - b.slot!.start);
    return this.groupClasses(rows, row => row.slot!, upcoming && !focus);
  });
  readonly teacherSessions = computed(() => this.live.state().slots.filter(slot => slot.teacherId === this.myTeacher()?.id));
  readonly nextTeachingSession = computed(() => this.teacherSessions()
    .filter(slot => !slot.closed && slot.end > this.now() && this.roster(slot.id).length)
    .sort((a,b) => a.start - b.start)[0]);
  readonly teacherClassGroups = computed(() => {
    const upcoming = this.classPeriod() === 'upcoming';
    const focus = this.focusedSlot();
    const date = this.classDate();
    const dateFormat = new Intl.DateTimeFormat('sv-SE',{timeZone:this.timezone(),year:'numeric',month:'2-digit',day:'2-digit'});
    const slots = this.teacherSessions().filter(slot => focus ? slot.id === focus :
      upcoming === (!slot.closed && slot.end > this.now()) &&
      (!this.classSubject() || slot.subject === this.classSubject()) &&
      (!date || dateFormat.format(slot.start) === date));
    slots.sort((a,b) => upcoming ? a.start-b.start : b.start-a.start);
    return this.groupClasses(slots, slot => slot, upcoming && !focus);
  });
  readonly classCount = computed(() => this.managingClasses() ? this.teacherClassGroups().length : this.studentClassGroups().length);
  readonly currentClassPage = computed(() => Math.min(this.classPage(), Math.max(0, Math.ceil(this.classCount()/this.classPageSize())-1)));
  readonly classOffset = computed(() => this.currentClassPage()*this.classPageSize());

  private groupClasses<T>(rows: T[], getSlot: (row: T) => LiveSlot, groupSeries: boolean): T[][] {
    const groups = new Map<string,T[]>();
    for (const row of rows) {
      const slot = getSlot(row);
      const key = groupSeries && slot.cohortId ? `series:${slot.cohortId}` : `slot:${slot.id}`;
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key,group);
    }
    return [...groups.values()];
  }

  async loadActivityResults(slot: LiveSlot, event: Event): Promise<void> {
    if (!(event.target as HTMLDetailsElement).open || this.activityResults()[slot.id]?.loading) return;
    this.activityResults.update(results => ({...results,[slot.id]:{loading:true}}));
    try {
      const result = await this.api.request<ClassActivityResult>('GET', `/live-classes/slots/${encodeURIComponent(slot.id)}/activities`);
      this.activityResults.update(results => ({...results,[slot.id]:{result}}));
    } catch {
      this.activityResults.update(results => ({...results,[slot.id]:{error:true}}));
    }
  }
  readonly myCohorts = computed(() => {
    const groups = new Map<string, { id: string; title: string; sessions: LiveSlot[] }>();
    for (const slot of this.live.state().slots) {
      if (!slot.cohortId || slot.closed || slot.teacherId !== this.myTeacher()?.id) continue;
      const group = groups.get(slot.cohortId) ?? { id: slot.cohortId, title: slot.cohortTitle ?? 'Weekly series', sessions: [] };
      group.sessions.push(slot);
      groups.set(group.id,group);
    }
    return [...groups.values()].map(group => ({...group, sessions: group.sessions.sort((a,b) => a.start - b.start)}));
  });
  readonly nextBooking = computed(() => nextStudentClass(this.live.state(), this.auth.user()?.id, this.now()));
  readonly bookingStatus = studentClassStatus;

  canJoin(slot: LiveSlot): boolean {
    const now = this.now();
    if (slot.closed || now >= slot.end) return false;
    const inJoinWindow = now >= slot.start - LIVE_CLASS_JOIN_LEAD_MS;
    if (this.externalMeeting(slot)) return inJoinWindow || slot.teacherId === this.myTeacher()?.id;
    return !slot.meetingUrl && !!slot.classroomAvailable && inJoinWindow;
  }

  private readonly latestWhiteboard = computed(() => latestCompletedSlotId(this.live.state(), this.now()));

  showWhiteboard(slot: LiveSlot): boolean {
    return isCurrentLiveSlot(slot, this.now()) || slot.id === this.latestWhiteboard();
  }

  externalMeeting(slot: LiveSlot): string {
    return safeMeetingUrl(slot.meetingUrl) ? slot.meetingUrl : '';
  }

  openBoardAfterMeetingClick(event: MouseEvent, slot: LiveSlot): void {
    this.live.openBoardAfterMeetingClick(event, slot, this.now());
  }

  async join(slot: LiveSlot): Promise<void> {
    await this.action(() => this.live.openClassroom(slot), 'Opening classroom...');
  }

  countdown(start: number): string {
    const seconds = Math.max(0, Math.ceil((start - this.now()) / 1000));
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor(minutes / 60) % 24;
    return [days ? `${days}d` : '', days || hours ? `${hours}h` : '', `${minutes % 60}m`]
      .filter(Boolean).join(' ');
  }
  /** Choose the requested live-class view and populate saved profile fields when asynchronous state arrives, without overwriting an active profile edit. */
  constructor() {
    if (this.adminScheduling) {
      this.tab.set('teach');
      void this.loadPlatformSchedule();
      return;
    }
    const params = this.route.snapshot.queryParamMap;
    const subject = this.categories.find(category => category === params.get('subject'));
    if (subject) this.subject.set(subject);
    const view = this.route.snapshot.data['view'] ?? params.get('view');
    if (this.demoPage) {
      this.tab.set('browse');
      const zone = this.timezones.find(option => option === params.get('zone'));
      if (zone) this.timezone.set(zone);
    }
    if (view === 'bookings') this.tab.set('bookings');
    if ((view === 'teach' || view === 'profile') && this.auth.isInstructor()) this.tab.set(view);
    if (view === 'profile' && !this.aboutPage && this.auth.isInstructor()) {
      void this.router.navigateByUrl('/instructor/about', { replaceUrl: true });
    }
    const teacherId = params.get('teacher');
    if (teacherId && !this.aboutPage) {
      this.tab.set('browse');
      this.chooseTeacher(teacherId);
      this.selectedSlot.set(params.get('slot') ?? '');
    }
    this.loadProfile();
    effect(() => {
      if (this.myTeacher() && !this.editingProfile() && !this.busy()) this.loadProfile();
    });
  }
  /** Copy saved teacher fields into the profile editor, supplying defaults for a new profile. */
  private loadProfile(): void {
    const teacher = this.myTeacher();
    this.bio = teacher?.bio ?? ''; this.languages = teacher?.languages ?? '';
    this.teachingSubject = teacher?.subject ?? 'Culture & Heritage'; this.photoUrl = teacher?.photoUrl ?? '';
  }
  /** Open a fresh copy of the saved profile and clear previous form errors. */
  editProfile(): void { this.loadProfile(); this.editingProfile.set(true); this.error.set(''); }
  /** Discard profile edits and restore the last saved teacher fields. */
  cancelProfile(): void { this.loadProfile(); this.editingProfile.set(false); this.error.set(''); }
  /** Validate and crop an image to a bounded square JPEG data URI; close the decoded bitmap after rendering. */
  async uploadPhoto(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement, file = input.files?.[0]; input.value = '';
    if (!file || this.photoBusy() || this.busy()) return;
    this.error.set('');
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      this.error.set('Choose a JPG, PNG, or WebP picture up to 2 MB.'); return;
    }
    this.photoBusy.set(true);
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 320;
        const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('Image preview unavailable');
        const side = Math.min(bitmap.width, bitmap.height);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 320, 320);
        ctx.drawImage(bitmap, (bitmap.width-side)/2, (bitmap.height-side)/2, side, side, 0, 0, 320, 320);
        this.photoUrl = canvas.toDataURL('image/jpeg', 0.85);
      } finally { bitmap.close(); }
    } catch { this.error.set('This picture could not be read. Try another JPG, PNG, or WebP image.'); }
    finally { this.photoBusy.set(false); }
  }
  /** Stop the page clock when leaving live classes. */
  ngOnDestroy(): void { clearInterval(this.timer); }
  /** Build a calendar date in the selected timezone so date filters match displayed slot times. */
  dateKey(time: number): string { const parts = new Intl.DateTimeFormat('en-US', { timeZone: this.timezone(), year:'numeric',month:'2-digit',day:'2-digit' }).formatToParts(time); return ['year','month','day'].map(type => parts.find(p => p.type === type)?.value).join('-'); }
  /** Format an epoch-millisecond instant with the selected timezone and a visible zone label. */
  when(time: number): string { return new Intl.DateTimeFormat(this.language.locale(), { timeZone: this.timezone(), weekday:'short', month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZoneName:'short' }).format(time); }
  /** Resolve the teacher display name for bookings and calendar exports. */
  teacherName(id: string): string {
    return this.assignableTeachers().find(t => t.id === id)?.name ?? this.live.state().teachers.find(t => t.id === id)?.name ?? 'Teacher';
  }
  /** Select a teacher and clear slot/date choices from the previous teacher. */
  chooseTeacher(id: string): void { this.teacherId.set(id); this.selectedSlot.set(''); this.date.set(''); this.error.set(''); }
  /** Require login before selecting a booking slot and preserve the live-class return destination. */
  chooseSlot(id: string): void {
    if (!this.auth.isLoggedIn()) {
      if (!this.browseDemos()) { this.signInForSlot(id); return; }
      this.selectedSlot.set(id);
      return;
    }
    this.selectedSlot.set(id);
    this.error.set('');
  }
  signInForSlot(id: string): void {
    const returnUrl = this.router.serializeUrl(this.router.createUrlTree([this.demoPage?'/demo-classes':'/live-classes'],{
      queryParams:{teacher:this.selectedTeacher()?.id,slot:id,subject:this.subject() === 'All'?null:this.subject(),show:this.allOfferings?'all':null,
        zone:this.demoPage?this.timezone():null,utm_campaign:this.demoPage?this.campaign:null},
    }));
    void this.router.navigate(['/login'],{queryParams:{returnUrl}});
  }
  /** Switch between discovery, bookings and availability while routing profile editing and enforcing role/login requirements. */
  changeTab(tab: string): void { if(tab === 'profile' && this.auth.isInstructor()) { void this.router.navigateByUrl('/instructor/about'); return; } if((tab === 'teach' || tab === 'profile') && !this.auth.isInstructor()) { this.tab.set('browse'); return; } if(tab !== 'browse' && !this.auth.isLoggedIn()) { void this.router.navigate(['/login'],{queryParams:{returnUrl:'/live-classes'}}); return; } this.tab.set(tab); this.error.set(''); }
  /** Run one page mutation at a time, show feedback and refresh stale live state after an error. */
  async action(work: () => Promise<void>, message: string): Promise<void> { if(this.busy()) return; this.busy.set(true); this.error.set(''); this.notice.set(''); try { await work(); this.notice.set(message); } catch(e) { this.error.set(e instanceof Error ? e.message : 'Please try again.'); this.live.refresh(); } finally { this.busy.set(false); } }
  /** Confirm a new or replacement booking, then clear the booking draft and open the booking list. */
  async book(): Promise<void> {
    const slot = this.activeSlot();
    if (!slot || !this.auth.isLoggedIn()) return;
    if (slot.paidPrice) {
      await this.action(async () => {
        const order=await this.live.createLiveCheckout(slot.id,this.goals,this.timezone());
        await this.router.navigate(['/checkout/orders',order.id]);
      },'');
      return;
    }
    await this.action(async () => {
      if (slot.cohortId) await this.live.enrollCohort(slot.cohortId, this.goals, this.timezone());
      else await this.live.book(slot.id, this.goals, this.rescheduling() || undefined, this.timezone(), slot.demoSubject ? this.campaign : undefined);
      this.selectedSlot.set('');
      this.rescheduling.set('');
      this.goals = '';
      this.classPeriod.set('upcoming');
      this.classPage.set(0);
      this.focusedSlot.set(null);
      if (this.auth.isInstructor()) this.personalClasses.set(true);
      this.tab.set('bookings');
    }, slot.demoSubject ? 'Your free demo is confirmed.' : slot.cohortId ? 'You are enrolled in the series. Your upcoming sessions are in My classes.' : 'Your class is confirmed. Add it to your calendar or send your teacher a note.');
  }
  /** Keep the original booking active while preparing a replacement slot selection. */
  reschedule(booking: Booking): void { this.rescheduling.set(booking.id); this.goals = booking.goals; const slot = this.live.state().slots.find(s => s.id === booking.slotId); this.tab.set('browse'); this.chooseTeacher(slot?.teacherId ?? ''); this.notice.set('Choose a new teacher or time. Your existing booking stays confirmed until you confirm the replacement.'); }
  /** Discard the replacement selection without cancelling the original confirmed booking. */
  cancelReschedule(): void { this.rescheduling.set(''); this.selectedSlot.set(''); this.goals = ''; this.notice.set('Rescheduling cancelled. Your original booking is unchanged.'); }
  /** Ask for confirmation before requesting cancellation of an upcoming class. */
  async cancel(booking: Booking): Promise<void> {
    if (window.confirm('Cancel this booking? The seat will become available to another student.')) {
      await this.action(() => this.live.cancel(booking.id), 'Booking cancelled.');
    }
  }
  /** Persist the teacher introduction, languages and optional picture, then leave edit mode after success. */
  async saveProfile(): Promise<void> {
    if (this.photoBusy()) return;
    const updating = !!this.myTeacher();
    await this.action(async () => {
      await this.live.saveTeacher({subject:this.teachingSubject,bio:this.bio,languages:this.languages,photoUrl:this.photoUrl});
      this.editingProfile.set(false);
    }, updating ? 'Teacher profile updated.' : 'Teacher profile saved. Open Live Classes to set your availability.');
  }
  /** Convert the device-local date input into an epoch instant and publish availability through the service. */
  async addSlot(): Promise<void> {
    await this.action(async () => {
      const capacity = this.offeringType === 'paid' ? 1 : this.capacity;
      const minimum = this.publishingPaidGroup ? 2 : 1;
      if (capacity === null || !Number.isInteger(capacity) || capacity < minimum || capacity > 50) {
        throw new Error(this.publishingPaidGroup ? 'Enter between 2 and 50 seats for the group.' : 'Enter a whole number between 1 and 50 for student seats.');
      }
      const start = new Date(this.start).getTime(), meetingUrl = this.sikaiVideo ? '' : this.meetingUrl;
      if (!Number.isFinite(start)) throw new Error('Choose a start date and time.');
      const assignedTeacher = this.adminScheduling ? this.publishingTeacher() : undefined;
      if (this.adminScheduling && !assignedTeacher) throw new Error('Choose an assigned teacher');
      const subject=this.offeringSubject || this.publishingTeacher()?.subject;
      if (!subject) throw new Error('Choose a subject');
      if (this.publishingDemo) {
        if (!this.demoLevel.trim() || !this.sessionTitle.trim()) throw new Error('Enter a session title and grade or skill level for the demo');
        await this.live.addSlot(start,this.minutes,meetingUrl,capacity,this.sikaiVideo,{demo:{subject,level:this.demoLevel.trim()},sessionTitle:this.sessionTitle.trim()},assignedTeacher?.id);
      } else if (this.publishingPaid) {
        if (!this.paidTitle.trim() || this.paidPrice == null || this.paidPrice <= 0) throw new Error('Enter a session title and a price greater than zero');
        await this.live.addSlot(start,this.minutes,meetingUrl,capacity,this.sikaiVideo,{paid:{title:this.paidTitle.trim(),price:this.paidPrice},sessionSubject:subject},assignedTeacher?.id);
      } else if (this.series) {
        const count = this.sessionCount;
        if (!this.cohortTitle.trim() || count === null || !Number.isInteger(count) || count < 2 || count > 26) {
          throw new Error('Enter a series name and between 2 and 26 weekly sessions.');
        }
        await this.live.addCohort(this.cohortTitle.trim(), this.timezones[0], count,
          {start, minutes: this.minutes, meetingUrl, capacity, sikaiVideo: this.sikaiVideo, sessionSubject:subject},assignedTeacher?.id);
      } else {
        if (!this.sessionTitle.trim()) throw new Error('Enter a session title');
        await this.live.addSlot(start,this.minutes,meetingUrl,capacity,this.sikaiVideo,{sessionTitle:this.sessionTitle.trim(),sessionSubject:subject},assignedTeacher?.id);
      }
      this.start = '';
      this.meetingUrl = '';
      this.sessionTitle = '';
      this.offeringSubject = '';
      this.sikaiVideo = false;
      this.capacity = this.publishingPaidGroup ? 4 : 1;
      if (this.adminScheduling) await this.loadPlatformSchedule();
    }, this.publishingDemo ? 'Free demo published.' : this.publishingPaid ? 'Paid session published.' : this.series ? 'Weekly series published. Students can enroll once for all upcoming sessions.' : 'Availability published. Students can now book this time.');
  }
  async loadPlatformSchedule(): Promise<void> {
    this.adminScheduleLoading.set(true);
    this.adminScheduleError.set('');
    try {
      const [teachers, slots] = await Promise.all([
        this.api.request<{id:string; name:string; subject:string}[]>('GET','/admin/live-classes/teachers'),
        this.api.request<ReturnType<typeof this.platformSlots>>('GET','/admin/live-classes'),
      ]);
      this.assignableTeachers.set(teachers);
      this.platformSlots.set(slots);
    } catch (error) {
      this.adminScheduleError.set(error instanceof Error ? error.message : 'Unable to load the platform schedule.');
    } finally {
      this.adminScheduleLoading.set(false);
    }
  }
  async retryTeacherEmail(slot: LiveSlot): Promise<void> {
    await this.action(async () => {
      await this.api.request('POST',`/admin/live-classes/slots/${encodeURIComponent(slot.id)}/teacher-email/retry`);
      await this.loadPlatformSchedule();
    },'Teacher email queued again.');
  }
  setOfferingType(type: typeof this.offeringType): void {
    this.offeringType=type;
    this.series=false;
    this.minutes=this.publishingDemo?15:45;
    this.capacity=this.publishingPaidGroup?4:1;
  }
  canConvertToDemo(slot: LiveSlot): boolean {
    return !slot.demoSubject && !slot.paidPrice && slot.start > this.now() && [900_000,1_800_000].includes(slot.end-slot.start) &&
      !this.bookings().some(row => row.booking.slotId === slot.id);
  }

  async convertToDemo(slot: LiveSlot, subject: string, level: string): Promise<void> {
    if (!this.canConvertToDemo(slot) || !subject || !level.trim()) return;
    await this.action(() => this.live.convertToDemo(slot.id,subject,level.trim()),'Free demo published.');
  }
  seriesSessions(id: string): LiveSlot[] { return this.availableSlots().filter(slot => slot.cohortId === id); }
  roster(slotId: string): Booking[] {
    return this.live.state().bookings.filter(booking => booking.slotId === slotId && booking.status === 'confirmed');
  }
  editSession(slot: LiveSlot): void {
    const date = new Date(slot.start);
    this.sessionStart = new Date(slot.start - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
    this.editingSession.set(slot.id);
  }
  async saveSessionTime(id: string): Promise<void> {
    await this.action(async () => {
      const start = new Date(this.sessionStart).getTime();
      if (!Number.isFinite(start)) throw new Error('Choose a new date and time.');
      await this.live.rescheduleSession(id,start);
      this.editingSession.set('');
      if (this.adminScheduling) await this.loadPlatformSchedule();
    }, 'Session schedule updated.');
  }
  async markAttendance(booking: Booking, status: string): Promise<void> {
    await this.action(() => this.live.markAttendance(booking.id,status),'Attendance saved.');
  }
  async enrollRosterStudent(id: string): Promise<void> {
    const email = this.rosterEmails[id]?.trim();
    if (!email) return;
    await this.action(async () => {
      await this.live.addCohortStudent(id,email);
      this.rosterEmails[id] = '';
    },'Student enrolled in all upcoming series sessions.');
  }
  /** Save a slot's meeting URL and display the mutation result. */
  async updateMeeting(id: string, url: string): Promise<void> { await this.action(() => this.live.updateMeeting(id,url),'Meeting link updated for this class.'); }
  /** Confirm withdrawal of an owned slot before sending the request. */
  async removeSlot(id: string): Promise<void> { if(window.confirm('Remove this available time?')) await this.action(() => this.live.removeSlot(id),'Availability removed.'); }
  /** Post the booking message and clear its draft only after the service succeeds. */
  async send(id: string): Promise<void> { await this.action(async () => { await this.live.message(id,this.messageDrafts[id] ?? ''); this.messageDrafts[id] = ''; },'Message sent.'); }
  /** Export a participant booking as a downloadable UTC iCalendar event and release the temporary download URL. */
  calendar(booking: Booking, slot: LiveSlot): void {
    this.downloadCalendar([{booking,slot}], 'sikai-class.ics');
  }
  seriesCalendar(id: string): void {
    const sessions = this.bookings().flatMap(({booking,slot}) =>
      slot?.cohortId === id && slot.start > this.now() && booking.status === 'confirmed' && booking.studentId === this.auth.user()?.id
        ? [{booking,slot}] : []);
    if (sessions.length) this.downloadCalendar(sessions, 'sikai-series.ics');
  }
  private downloadCalendar(sessions: { booking: Booking; slot: LiveSlot }[], name: string): void {
    /** Convert an instant to the compact UTC timestamp required by iCalendar. */
    const stamp = (time: number) => new Date(time).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z/,'Z');
    /** Escape line breaks and reserved punctuation before inserting text into iCalendar fields. */
    const escape = (text: string) => text.replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
    const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Sikai//Live Classes//EN'];
    for (const {booking,slot} of sessions) {
      lines.push('BEGIN:VEVENT',`UID:${booking.id}@sikai.local`,`DTSTAMP:${stamp(Date.now())}`,`DTSTART:${stamp(slot.start)}`,`DTEND:${stamp(slot.end)}`,
        `SUMMARY:${escape(slot.cohortTitle || 'Sikai class with ' + this.teacherName(slot.teacherId))}`,
        `DESCRIPTION:${escape(booking.goals || 'Your Sikai live learning session.')}`,`LOCATION:${escape(slot.meetingUrl || 'Sikai Live Classes')}`,
        'BEGIN:VALARM','TRIGGER:-PT15M','ACTION:DISPLAY','DESCRIPTION:Sikai class starts in 15 minutes','END:VALARM','END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    const url = URL.createObjectURL(new Blob([lines.join('\r\n')+'\r\n'],{type:'text/calendar;charset=utf-8'})); const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
  }
}
