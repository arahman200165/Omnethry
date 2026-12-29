import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ProjectInfo, ProjectState, projectStates } from '@omnethry/contracts/planning';
import { TranslatePipe } from '../core/i18n';
import { projectStatusKey } from '../core/planning';
import { PlanningChanges } from '../core/planning-changes';

/** A project's state, what it is for and how far along its tasks are. */
@Component({
  selector: 'app-project-panel',
  imports: [RouterLink, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="field">
      <label for="project-status">{{ 'task.status' | t }}</label>
      <div class="control">
        <select
          #status
          id="project-status"
          [disabled]="readOnly() || busy()"
          (change)="to($any(status.value)); status.value = project().status"
        >
          @for (option of states; track option) {
            <option [value]="option" [selected]="project().status === option">{{ statusKey(option) | t }}</option>
          }
        </select>
      </div>
    </div>
    <p>
      {{
        'project.counts'
          | t
            : {
                open: +project().counts.open,
                waiting: +project().counts.waiting,
                done: +project().counts.done,
              }
      }}
    </p>
    <form class="form" novalidate (submit)="save($event, outcome.value, target.value)">
      <div class="field">
        <label for="project-outcome">{{ 'project.outcome' | t }}</label>
        <div class="control">
          <textarea
            #outcome
            id="project-outcome"
            rows="3"
            dir="auto"
            maxlength="2000"
            [readOnly]="readOnly()"
            [value]="project().outcome"
          ></textarea>
        </div>
        <p class="hint">{{ 'project.outcomeHint' | t }}</p>
      </div>
      <div class="field">
        <label for="project-target">{{ 'project.target' | t }}</label>
        <div class="control">
          <input #target id="project-target" type="date" [disabled]="readOnly()" [value]="project().targetDate ?? ''" />
        </div>
      </div>
      @if (!readOnly()) {
        <button type="submit" class="button small" [disabled]="busy()">{{ 'capture.save' | t }}</button>
      }
    </form>
    @if (link()) {
      <a class="button small" [routerLink]="['/library/projects', recordId()]" [queryParams]="{ item: null }">
        {{ 'project.open' | t }}
      </a>
    }
  `,
  styles: `
    :host {
      display: grid;
      gap: var(--space-m);
    }

    p {
      margin: 0;
    }

    a.button {
      justify-self: start;
      text-decoration: none;
    }
  `,
})
export class ProjectPanel {
  readonly recordId = input.required<string>();
  readonly revision = input.required<number>();
  readonly project = input.required<ProjectInfo>();
  readonly readOnly = input(false);
  /** Whether to offer the project's own page, which this panel is also part of. */
  readonly link = input(true);
  readonly changed = output<void>();

  private readonly changes = inject(PlanningChanges);
  protected readonly states = projectStates;
  protected readonly statusKey = projectStatusKey;
  protected readonly busy = signal(false);

  protected to(status: ProjectState): void {
    const from = this.project().status;
    if (status === from) return;
    void this.act(() => this.changes.projectStatus(this.recordId(), this.revision(), status, from));
  }

  protected save(event: Event, outcome: string, target: string): void {
    event.preventDefault();
    const before = { outcome: this.project().outcome, targetDate: this.project().targetDate ?? null };
    void this.act(() =>
      this.changes.updateProject(this.recordId(), this.revision(), { outcome, targetDate: target || null }, before),
    );
  }

  private async act(change: () => Promise<boolean>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await change();
      this.changed.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
