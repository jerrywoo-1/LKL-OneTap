import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import {
  ACTIVITY_TYPE_BADGE_BASE_CLASS,
  getActivityTypeBadgeClass,
  getActivityTypeLabel,
} from '@/lib/activity-type-styles';

export function ActivityTypeBadge({ activityType }: { activityType: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        ACTIVITY_TYPE_BADGE_BASE_CLASS,
        getActivityTypeBadgeClass(activityType)
      )}
    >
      {getActivityTypeLabel(activityType)}
    </Badge>
  );
}
