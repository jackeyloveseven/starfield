// next/src/ui/types.ts — the contract shared by panels.ts and views.ts.
import type { Bus } from './store.js';

export interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm?: () => void;
}

/** Everything a panel body may do. No direct DOM access to the shell. */
export interface PanelApi {
  close(): void;
  confirm(options: ConfirmOptions): void;
  bus: Bus;
}

export interface PanelSpec {
  id: string;
  title: string;
  subtitle: string;
  render(body: HTMLElement, api: PanelApi): void;
  footer?(api: PanelApi): HTMLElement[];
}
