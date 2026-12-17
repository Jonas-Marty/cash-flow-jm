import * as React from "react";
import { Input } from "@/components/ui/input";
import { SuggestionList } from "@/components/SuggestionList";
import { listKeyHandler } from "@/lib/listKeyHandler";
import type { Transaction } from "@/lib/finance";
import { scoreDescriptions, type DescriptionContext } from "@/lib/descriptionScoring";

export interface DescriptionAutocompleteProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onSelect?: (value: string) => void;
  transactions: Transaction[];
  /** Account and category on the form: descriptions used with them rank higher. */
  ctx?: DescriptionContext;
  placeholder?: string;
  maxItems?: number;
  className?: string;
  /** Classes for the input itself, e.g. the tables' compact `h-8`. */
  inputClassName?: string;
}

export function DescriptionAutocomplete({
  id,
  value,
  onChange,
  onSelect,
  transactions,
  ctx,
  placeholder,
  maxItems = 8,
  className,
  inputClassName,
}: DescriptionAutocompleteProps) {
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);

  const sourceAccountId = ctx?.sourceAccountId;
  const categoryId = ctx?.categoryId;
  const items = React.useMemo(() => {
    return scoreDescriptions(transactions, value, { sourceAccountId, categoryId }).slice(
      0,
      maxItems,
    );
  }, [transactions, value, maxItems, sourceAccountId, categoryId]);

  // Reset highlight when items change
  React.useEffect(() => {
    setActive(0);
  }, [value, items.length]);

  const commit = (v: string) => {
    onChange(v);
    onSelect?.(v);
    setOpen(false);
  };

  // Nothing to suggest when the only match is what is already typed.
  const showList =
    open &&
    items.length > 0 &&
    !(items.length === 1 && items[0].description.toLowerCase() === value.trim().toLowerCase());

  return (
    <SuggestionList
      className={className}
      open={showList}
      onClose={() => setOpen(false)}
      items={items}
      active={active}
      onActive={setActive}
      onPick={(it) => commit(it.description)}
      itemKey={(it) => it.description}
      listId={id ? `${id}-listbox` : undefined}
      optionId={id ? (i) => `${id}-opt-${i}` : undefined}
      renderItem={(it) => (
        <>
          <span className="truncate">{it.description}</span>
          {it.count > 1 && (
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {it.count}×
            </span>
          )}
        </>
      )}
      field={
        <Input
          id={id}
          value={value}
          className={inputClassName}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-expanded={showList}
          aria-autocomplete="list"
          aria-controls={id ? `${id}-listbox` : undefined}
          aria-activedescendant={showList && id ? `${id}-opt-${active}` : undefined}
          onKeyDown={listKeyHandler({
            open: showList,
            count: items.length,
            setActive,
            pickActive: () => commit(items[active].description),
            close: () => setOpen(false),
            openList: () => setOpen(true),
          })}
        />
      }
    />
  );
}
