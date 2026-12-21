import {
  BarChart3,
  Boxes,
  ClipboardList,
  Filter,
  LayoutDashboard,
  MapPin,
  ScanLine,
  Settings,
  ShoppingCart,
  Store,
  Tag,
  TrendingUp,
} from "lucide-react";
import type { NavItem } from "@/lib/config/navigation";

export function NavIcon({
  name,
  className = "h-4 w-4",
}: {
  name: NavItem["icon"];
  className?: string;
}) {
  switch (name) {
    case "layout-dashboard":
      return <LayoutDashboard className={className} />;
    case "scan-line":
      return <ScanLine className={className} />;
    case "filter":
      return <Filter className={className} />;
    case "boxes":
      return <Boxes className={className} />;
    case "map-pin":
      return <MapPin className={className} />;
    case "tag":
      return <Tag className={className} />;
    case "shopping-cart":
      return <ShoppingCart className={className} />;
    case "clipboard-list":
      return <ClipboardList className={className} />;
    case "trending-up":
      return <TrendingUp className={className} />;
    case "store":
      return <Store className={className} />;
    case "bar-chart-3":
      return <BarChart3 className={className} />;
    case "settings":
      return <Settings className={className} />;
  }
}
