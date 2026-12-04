import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut,
} from '@/components/ui/dropdown-menu';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  useLayoutEffect,
  type ComponentProps,
  type Ref,
  useRef,
  Fragment,
  type ReactNode,
} from 'react';

export type IconName =
  | 'expand'
  | 'restore'
  | 'attachment'
  | 'team'
  | 'backlog'
  | 'priority'
  | 'assignee'
  | 'project'
  | 'label'
  | 'grid'
  | 'inbox'
  | 'issues'
  | 'spark'
  | 'folder'
  | 'view'
  | 'more'
  | 'plus'
  | 'chevron'
  | 'search'
  | 'filter'
  | 'sliders'
  | 'circle'
  | 'check'
  | 'calendar'
  | 'users'
  | 'flag'
  | 'close'
  | 'bell'
  | 'link'
  | 'arrow'
  | 'dots'
  | 'edit'
  | 'star'
  | 'arrow-up'
  | 'arrow-down';

const paths: Record<IconName, ReactNode> = {
  expand: <path d="M14 4h6v6m0-6-7 7M10 20H4v-6m0 6 7-7" />,
  restore: <path d="M20 10h-6V4m0 6 7-7M4 14h6v6m0-6-7 7" />,
  attachment: <path d="m9 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l8-8a3 3 0 0 1 4 4l-7 7a1 1 0 0 1-2-2l6-6" />,
  team: <><path d="m3 5 2 2 4-4m-6 10 2 2 4-4m-6 10 2 2 4-4M13 5h8M13 13h8M13 21h8" /></>,
  backlog: <circle cx="12" cy="12" r="9" strokeDasharray="1 3" strokeWidth="3" />,
  priority: <path d="M3 12h3m4 0h4m4 0h3" />,
  assignee: <><circle cx="12" cy="12" r="9" strokeDasharray="1 4" /><circle cx="12" cy="9" r="3" /><path d="M5 19a7 7 0 0 1 14 0" /></>,
  project: <><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10" /></>,
  label: <><path d="M9 5h11v14H9l-7-7z" /><circle cx="9" cy="12" r="1" /></>,
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z" />,
  'arrow-up': <path d="M12 20V4m-5 5 5-5 5 5" />,
  'arrow-down': <path d="M12 4v16m-5-5 5 5 5-5" />,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
  inbox: <><path d="M4 4h16v12l-3 4H7l-3-4z" /><path d="M4 14h5l2 3h2l2-3h5" /></>,
  issues: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6m0 4h.01" /></>,
  spark: <path d="m12 2 1.8 7.2L21 11l-7.2 1.8L12 20l-1.8-7.2L3 11l7.2-1.8z" />,
  folder: <path d="M3 6h7l2 2h9v11H3z" />,
  view: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  chevron: <path d="m7 10 5 5 5-5" />,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 5 5" /></>,
  filter: <path d="M3 5h18l-7 8v6l-4 2v-8z" />,
  sliders: <><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" fill="currentColor" /><circle cx="16" cy="12" r="2" fill="currentColor" /><circle cx="11" cy="18" r="2" fill="currentColor" /></>,
  circle: <circle cx="12" cy="12" r="9" />,
  check: <path d="m5 12 5 5L20 7" />,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18" /></>,
  users: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-2a6 6 0 0 1 12 0v2" /><circle cx="18" cy="8" r="2" /><path d="M17 14a5 5 0 0 1 4 5" /></>,
  flag: <path d="M5 21V4m0 1c5-3 9 3 15 0v11c-6 3-10-3-15 0" />,
  close: <path d="M5 5l14 14M19 5 5 19" />,
  bell: <><path d="M5 17h14l-2-3V9a5 5 0 0 0-10 0v5z" /><path d="M10 20h4" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7 .3l2-2a5 5 0 0 0-7-7l-2 2" /><path d="M14 11a5 5 0 0 0-7-.3l-2 2a5 5 0 0 0 7 7l2-2" /></>,
  arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
  dots: <><circle cx="6" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18" cy="12" r="1" /></>,
  edit: <><path d="m4 17 12-12 3 3L7 20H4z" /><path d="M14 7l3 3" /></>,
};

export function LinearIcon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export type LinearButtonProps = {
  children?: ReactNode;
  icon?: IconName;
  tone?: 'quiet' | 'primary' | 'ghost';
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  title?: string;
  ariaLabel?: string;
  ariaExpanded?: boolean;
  ariaControls?: string;
  buttonRef?: Ref<HTMLButtonElement>;
  type?: 'button' | 'submit';
};

export function LinearButton({ children, icon, tone = 'quiet', onClick, disabled, className = '', title, ariaLabel, ariaExpanded, ariaControls, buttonRef, type = 'button' }: LinearButtonProps) {
  return (
    <Button
      variant={tone === 'primary' ? 'default' : tone === 'ghost' ? 'ghost' : 'outline'}
      size="sm"
      ref={buttonRef}
      type={type}
      title={title}
      aria-label={ariaLabel}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      className={`linear-button linear-button--${tone} ${className}`.trim()}
      onClick={onClick}
      disabled={disabled}
    >
      {icon && <LinearIcon name={icon} />}
      {children && <span>{children}</span>}
    </Button>
  );
}

export function LinearPill({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'orange' | 'purple' | 'green' }) {
  return <Badge variant="secondary" className={`linear-pill linear-pill--${tone}`}>{children}</Badge>;
}

export type LinearOption = { id: string; label: string; icon?: IconName };

export type LinearAccountAction = {
  id: string;
  label: string;
  shortcut?: string;
  separatorBefore?: boolean;
  trailingArrow?: boolean;
};

export type LinearAccountMenuProps = {
  label: string;
  mark?: string;
  menuLabel?: string;
  actions: LinearAccountAction[];
  onSelect: (id: string) => void;
};

function LinearAccountShortcut({ shortcut }: { shortcut: string }) {
  return <DropdownMenuShortcut className="linear-account-shortcut">{shortcut.split(/(\s+)/).map((part, index) => {
    if (!part.trim()) return part;
    return part.toLowerCase() === 'then'
      ? <span key={index}>{part}</span>
      : <kbd key={index}>{part}</kbd>;
  })}</DropdownMenuShortcut>;
}

export function LinearAccountMenu({ label, mark, menuLabel = label, actions, onSelect }: LinearAccountMenuProps) {
  return (
    <div className="linear-account">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="linear-account-trigger" aria-label={menuLabel}>
            {mark && <span className="linear-workspace-mark" aria-hidden="true">{mark}</span>}
            <span className="linear-account-label">{label}</span>
            <LinearIcon name="chevron" size={13} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" aria-label={menuLabel}>
          {actions.map((action) => (
            <Fragment key={action.id}>
              {action.separatorBefore && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => onSelect(action.id)}>
                {action.label}
                {action.shortcut && <LinearAccountShortcut shortcut={action.shortcut} />}
                {action.trailingArrow && <span aria-hidden="true">▸</span>}
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export type LinearMenuProps = {
  label: string;
  menuLabel?: string;
  options: LinearOption[];
  value?: string;
  onSelect: (id: string) => void;
  onOpenChange?: (open: boolean) => void;
  icon?: IconName;
  align?: 'left' | 'right';
  defaultOpen?: boolean;
  showChevron?: boolean;
  iconOnly?: boolean;
  kind?: 'selection' | 'action';
  disabled?: boolean;
};

export function LinearMenu({ label, menuLabel = label, options, value, onSelect, onOpenChange, icon, align = 'left', defaultOpen = false, showChevron = true, iconOnly = false, kind = 'selection', disabled = false }: LinearMenuProps) {
  const optionLabel = (option: LinearOption) => <>
    {option.icon && <LinearIcon name={option.icon} />}
    {option.label}
  </>;
  return (
    <div className="linear-menu-wrap">
      <DropdownMenu defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="sm" variant="ghost" className="linear-menu-trigger" disabled={disabled} aria-label={menuLabel}>
            {icon && <LinearIcon name={icon} />}
            {!iconOnly && <span>{label}</span>}
            {showChevron && <LinearIcon name="chevron" size={12} />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align === 'left' ? 'start' : 'end'} aria-label={menuLabel}>
          {kind === 'action' ? options.map(option => (
            <DropdownMenuItem key={option.id} onSelect={() => onSelect(option.id)}>{optionLabel(option)}</DropdownMenuItem>
          )) : (
            <DropdownMenuRadioGroup value={value} onValueChange={onSelect}>
              {options.map(option => (
                <DropdownMenuRadioItem key={option.id} value={option.id}>{optionLabel(option)}</DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function LinearTabs({ items, active, onChange, label = 'Views' }: { items: LinearOption[]; active: string; onChange: (id: string) => void; label?: string }) {
  return <Tabs value={active} onValueChange={onChange}>
    <TabsList className="linear-tabs" aria-label={label} variant="line">
      {items.map(item => <TabsTrigger key={item.id} value={item.id}>{item.label}</TabsTrigger>)}
    </TabsList>
  </Tabs>;
}

export function LinearToast({ message, detail, onDismiss, tone = 'success' }: { message: string; detail?: string; onDismiss?: () => void; tone?: 'success' | 'error' }) {
  return (
    <div className={`linear-toast linear-toast--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="linear-toast-dot" aria-hidden="true">{tone === 'success' ? '✓' : '!'}</span>
      <span className="linear-toast-copy"><strong>{message}</strong>{detail && <small>{detail}</small>}</span>
      {onDismiss && <button type="button" aria-label="Dismiss notification" onClick={onDismiss}>×</button>}
    </div>
  );
}

// Keep short copy compact while allowing multiline content and viewport changes.
export function LinearAutoTextarea({ scrollAtMaxHeight = false, ...props }: ComponentProps<'textarea'> & { scrollAtMaxHeight?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = ref.current;
    if (!field) return;
    const resize = () => {
      field.style.overflowY = 'hidden';
      field.style.height = '0px';
      // scrollHeight rounds fractional line heights; leave room for that rounding.
      field.style.height = `${field.scrollHeight + 1}px`;
      if (scrollAtMaxHeight && field.scrollHeight > field.clientHeight) field.style.overflowY = 'auto';
    };
    resize();
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return;
      width = field.clientWidth;
      resize();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [props.value, scrollAtMaxHeight]);
  return <Textarea {...props} ref={ref} rows={1} />;
}
