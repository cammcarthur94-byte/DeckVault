import { Inbox } from "lucide-react";
import { cn } from "@/lib/utils";

interface TableEmptyContentProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

export function TableEmptyContent({
  icon,
  title,
  description,
  action,
  className,
}: TableEmptyContentProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center px-4 py-8 text-center",
        className
      )}
    >
      <div className="mb-2 flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground">
        {icon ?? <Inbox className="h-4 w-4" />}
      </div>
      <p className="text-xs font-medium text-foreground">{title}</p>
      {description && (
        <p className="mt-1 max-w-md text-[11px] text-muted-foreground">
          {description}
        </p>
      )}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

interface TableEmptyRowProps extends TableEmptyContentProps {
  colSpan: number;
}

export function TableEmptyRow({
  colSpan,
  icon,
  title,
  description,
  action,
  className,
}: TableEmptyRowProps) {
  return (
    <tr>
      <td colSpan={colSpan} className="p-0">
        <TableEmptyContent
          icon={icon}
          title={title}
          description={description}
          action={action}
          className={className}
        />
      </td>
    </tr>
  );
}
