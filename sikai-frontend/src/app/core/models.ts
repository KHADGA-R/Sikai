export type Level = 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED';
import { Category } from './categories';
export type { Category } from './categories';
/** Shared catalog projection; price, publication and real lesson count are supplied by the server. */
export interface Course {
  id: number; title: string; description: string; instructor: string;
  ownerId?: string;
  category: Category; subcategory?: string; price: number; isFree: boolean; level: Level;
  offerPrice?: number | null; offerEndsAt?: number | null;
  rating: number; enrollmentCount?: number; recentEnrollmentCount?: number; durationHours: number; lessons: number; emoji: string;
  accent: string; published: boolean; grade?: number;
  summary?: string; audience?: string; prerequisites?: string; outcomes?: string; language?: string; coverAssetId?: string;
}
export function currentCoursePrice(course: Pick<Course, 'price' | 'offerPrice' | 'offerEndsAt'>): number {
  return course.offerPrice != null && (course.offerEndsAt ?? 0) > Date.now() ? course.offerPrice : course.price;
}
/** Minimal learning projection: use a real numeric server ID when persisting completion. */
export interface Lesson { id: number; title: string; minutes: number; }
