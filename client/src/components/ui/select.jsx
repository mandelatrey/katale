import * as React from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from '../Icons';
import { cn } from '../../lib/utils';

const Select = SelectPrimitive.Root;
const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

const SelectTrigger = React.forwardRef(
  ({ className, children, ...props }, ref) => (
    <SelectPrimitive.Trigger
      ref={ref}
      className={cn(
        'group flex min-h-[40px] w-full items-center justify-between gap-2 rounded-lg border border-[var(--line-field)] bg-[var(--surface)] pl-3.5 pr-3 py-2 text-[13px] font-semibold tracking-[-0.01em] text-[var(--text)] outline-none transition-[color,background-color,border-color,box-shadow,opacity]',
        'shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-[var(--line)]',
        'focus:border-[var(--accent)] focus:ring-[3px] focus:ring-[var(--accent)]/15',
        'data-[state=open]:border-[var(--accent)] data-[state=open]:ring-[3px] data-[state=open]:ring-[var(--accent)]/15',
        'disabled:cursor-not-allowed disabled:opacity-50',
        'placeholder:text-[var(--text-subtle)]',
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-subtle)] transition-transform duration-150 group-data-[state=open]:rotate-180 group-data-[state=open]:text-[var(--accent)]" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
);
SelectTrigger.displayName = SelectPrimitive.Trigger.displayName;

const SelectContent = React.forwardRef(
  ({ className, children, position = 'popper', ...props }, ref) => (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        ref={ref}
        className={cn(
          'z-[3100] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-[var(--line-field)] bg-[var(--surface)] text-[var(--text)]',
          'shadow-[0_12px_32px_-8px_rgba(15,23,42,0.14),0_4px_8px_-4px_rgba(15,23,42,0.06)]',
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0',
          'data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2',
          className
        )}
        position={position}
        sideOffset={6}
        {...props}
      >
        <SelectPrimitive.ScrollUpButton className="flex cursor-default items-center justify-center py-1 text-[var(--text-subtle)]">
          <ChevronUp className="h-3.5 w-3.5" />
        </SelectPrimitive.ScrollUpButton>
        <SelectPrimitive.Viewport className="p-1.5 max-h-[260px] overflow-y-auto">
          {children}
        </SelectPrimitive.Viewport>
        <SelectPrimitive.ScrollDownButton className="flex cursor-default items-center justify-center py-1 text-[var(--text-subtle)]">
          <ChevronDown className="h-3.5 w-3.5" />
        </SelectPrimitive.ScrollDownButton>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
);
SelectContent.displayName = SelectPrimitive.Content.displayName;

const SelectLabel = React.forwardRef(
  ({ className, ...props }, ref) => (
    <SelectPrimitive.Label
      ref={ref}
      className={cn(
        'mx-1 mt-0.5 mb-1.5 border-b border-[var(--surface-sunk)] px-2.5 pt-1.5 pb-2 text-[12px] font-semibold text-[var(--text-subtle)]',
        className
      )}
      {...props}
    />
  )
);
SelectLabel.displayName = SelectPrimitive.Label.displayName;

const SelectItem = React.forwardRef(
  ({ className, children, icon, ...props }, ref) => (
    <SelectPrimitive.Item
      ref={ref}
      className={cn(
        'relative flex w-full cursor-pointer select-none items-center gap-2.5 rounded-md pl-2.5 pr-9 py-1.5 text-[13px] font-normal text-[var(--text-muted)] outline-none transition-colors',
        'hover:bg-[var(--bg)] hover:text-[var(--text)]',
        'focus:bg-[var(--surface-sunk)] focus:text-[var(--text)]',
        'data-[state=checked]:bg-[var(--accent-tint)] data-[state=checked]:font-semibold data-[state=checked]:tracking-[-0.01em] data-[state=checked]:text-[var(--ink)]',
        'data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className
      )}
      {...props}
    >
      {icon && (
        <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-[var(--accent)]">
          {icon}
        </span>
      )}
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <span className="absolute right-3 flex h-4 w-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <Check className="h-3.5 w-3.5 text-[var(--accent)]" />
        </SelectPrimitive.ItemIndicator>
      </span>
    </SelectPrimitive.Item>
  )
);
SelectItem.displayName = SelectPrimitive.Item.displayName;

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
};

