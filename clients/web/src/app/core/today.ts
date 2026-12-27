import { inject, Injectable } from '@angular/core';
import { components } from '@omnethry/contracts';
import { DueReminder, SnoozeChoice, TodayView, WeekDayName, WorkingHours } from '@omnethry/contracts/today';
import { call } from './api';
import { API_CLIENT } from './api-client';
import { PlanningChanges } from './planning-changes';
import { Session } from './session';
import { Undo } from './undo';

export type DueReminders = components['schemas']['DueReminders'];

export interface ReminderWhen {
  at?: { date: string; time: string };
  before?: { days: number; minutes: number };
}

export interface HoursDay {
  day: WeekDayName;
  start: string;
  end: string;
}

/** Today, its commitments, working hours and reminders. Reading here, changing by command. */
@Injectable({ providedIn: 'root' })
export class Today {
  private readonly client = inject(API_CLIENT);
  private readonly session = inject(Session);
  private readonly changes = inject(PlanningChanges);
  private readonly undo = inject(Undo);

  day(date?: string): Promise<TodayView> {
    return call(this.client.GET('/api/v1/today', { params: { query: date ? { date } : {} } }));
  }

  due(): Promise<DueReminders> {
    return call(this.client.GET('/api/v1/reminders'));
  }

  hours(): Promise<WorkingHours> {
    return call(this.client.GET('/api/v1/planning/hours'));
  }

  /** Commits to a task for a day. `full` says that one of the three has to make way. */
  async pin(id: string, date: string, replaces?: string): Promise<'done' | 'full' | 'failed'> {
    try {
      await this.session.command('commitment.pin', { date, replaces }, { subjectId: id });
      this.undo.show({ key: 'done.pinned' });
      return 'done';
    } catch (error) {
      if ((error as { code?: string }).code === 'commitment.full') return 'full';
      this.changes.failed(error);
      return 'failed';
    }
  }

  unpin(id: string, date: string): Promise<boolean> {
    return this.send('commitment.unpin', { date }, id);
  }

  addReminder(id: string, revision: number, reminderId: string, when: ReminderWhen): Promise<boolean> {
    return this.send('reminder.add', { reminderId, ...when }, id, revision);
  }

  removeReminder(id: string, revision: number, reminderId: string): Promise<boolean> {
    return this.send('reminder.remove', { reminderId }, id, revision);
  }

  dismiss(reminder: DueReminder): Promise<boolean> {
    return this.send(
      'reminder.dismiss',
      { reminderId: reminder.reminderId, firedAt: reminder.firedAt },
      reminder.recordId,
    );
  }

  snooze(reminder: DueReminder, until: SnoozeChoice, at?: { date: string; time: string }): Promise<boolean> {
    return this.send(
      'reminder.snooze',
      { reminderId: reminder.reminderId, firedAt: reminder.firedAt, until, at },
      reminder.recordId,
    );
  }

  async setHours(revision: number, bufferMinutes: number, days: HoursDay[]): Promise<boolean> {
    try {
      await this.session.command('planning.set_hours', { bufferMinutes, days }, { expectedRevision: revision });
      return true;
    } catch (error) {
      this.changes.failed(error);
      return false;
    }
  }

  private async send(type: string, payload: object, id: string, revision?: number): Promise<boolean> {
    try {
      await this.session.command(type, payload, { subjectId: id, expectedRevision: revision });
      return true;
    } catch (error) {
      this.changes.failed(error);
      return false;
    }
  }
}
