import { BarChart3 } from "lucide-react";

export function PageHeader({ title, description, action, icon }: { title: string; description?: string; action?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <p className="label-mono flex items-center gap-2 text-cyan">{icon ?? <BarChart3 className="h-3.5 w-3.5" />} CDD</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-mist">{description}</p>}
      </div>
      {action}
    </div>
  );
}
