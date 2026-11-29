import { Component, input, output } from '@angular/core';
import { ThemeIconComponent } from './theme-icon.component';

const tools = [
  ['pen', 'Pen'], ['highlighter', 'Highlighter'], ['text', 'Text'],
  ['equation', 'Equation'], ['eraser', 'Eraser'],
] as const;
type DrawingTool = (typeof tools)[number][0];

@Component({
  selector: 'app-whiteboard-drawing-tools',
  imports: [ThemeIconComponent],
  template: `
    <div role="group" aria-label="Drawing tools">
      @for (item of tools; track item[0]) {
        <button type="button" [attr.aria-label]="item[1]" [title]="item[1]"
          [attr.aria-pressed]="active() === item[0]" (click)="chosen.emit(item[0])">
          <app-theme-icon [name]="item[0]" />
        </button>
      }
    </div>
  `,
  styles: `
    div { display: flex; gap: 3px; }
    button { display: grid; place-items: center; width: 36px; height: 36px; padding: 0;
      border: 1px solid transparent; border-radius: 7px; background: transparent; color: #000; }
    button:hover { background: #e8f2eb; }
    button[aria-pressed=true] { background: #dcece3; border-color: #9bbfaf; }
    app-theme-icon { width: 18px; height: 18px; }
  `,
})
export class WhiteboardDrawingToolsComponent {
  readonly active = input.required<string>();
  readonly chosen = output<DrawingTool>();
  protected readonly tools = tools;
}
