import type { SHARED } from "../../protocol/addon.ts";
import * as Accordion from "@base-ui/react/accordion";
import * as AlertDialog from "@base-ui/react/alert-dialog";
import * as Autocomplete from "@base-ui/react/autocomplete";
import * as Avatar from "@base-ui/react/avatar";
import * as Button from "@base-ui/react/button";
import * as Checkbox from "@base-ui/react/checkbox";
import * as CheckboxGroup from "@base-ui/react/checkbox-group";
import * as Collapsible from "@base-ui/react/collapsible";
import * as Combobox from "@base-ui/react/combobox";
import * as ContextMenu from "@base-ui/react/context-menu";
import * as Dialog from "@base-ui/react/dialog";
import * as Drawer from "@base-ui/react/drawer";
import * as Field from "@base-ui/react/field";
import * as Fieldset from "@base-ui/react/fieldset";
import * as Form from "@base-ui/react/form";
import * as Input from "@base-ui/react/input";
import * as Menu from "@base-ui/react/menu";
import * as Menubar from "@base-ui/react/menubar";
import * as MergeProps from "@base-ui/react/merge-props";
import * as Meter from "@base-ui/react/meter";
import * as NavigationMenu from "@base-ui/react/navigation-menu";
import * as NumberField from "@base-ui/react/number-field";
import * as Popover from "@base-ui/react/popover";
import * as PreviewCard from "@base-ui/react/preview-card";
import * as Progress from "@base-ui/react/progress";
import * as Radio from "@base-ui/react/radio";
import * as RadioGroup from "@base-ui/react/radio-group";
import * as ScrollArea from "@base-ui/react/scroll-area";
import * as Select from "@base-ui/react/select";
import * as Separator from "@base-ui/react/separator";
import * as Slider from "@base-ui/react/slider";
import * as Switch from "@base-ui/react/switch";
import * as Tabs from "@base-ui/react/tabs";
import * as Toast from "@base-ui/react/toast";
import * as Toggle from "@base-ui/react/toggle";
import * as ToggleGroup from "@base-ui/react/toggle-group";
import * as Toolbar from "@base-ui/react/toolbar";
import * as Tooltip from "@base-ui/react/tooltip";
import * as UseRender from "@base-ui/react/use-render";

// a file of its own, loaded once a piece asks for a part of it
export const BASE: Record<Extract<(typeof SHARED)[number], `@base-ui/${string}`>, object> = {
  "@base-ui/react/accordion": Accordion,
  "@base-ui/react/alert-dialog": AlertDialog,
  "@base-ui/react/autocomplete": Autocomplete,
  "@base-ui/react/avatar": Avatar,
  "@base-ui/react/button": Button,
  "@base-ui/react/checkbox": Checkbox,
  "@base-ui/react/checkbox-group": CheckboxGroup,
  "@base-ui/react/collapsible": Collapsible,
  "@base-ui/react/combobox": Combobox,
  "@base-ui/react/context-menu": ContextMenu,
  "@base-ui/react/dialog": Dialog,
  "@base-ui/react/drawer": Drawer,
  "@base-ui/react/field": Field,
  "@base-ui/react/fieldset": Fieldset,
  "@base-ui/react/form": Form,
  "@base-ui/react/input": Input,
  "@base-ui/react/menu": Menu,
  "@base-ui/react/menubar": Menubar,
  "@base-ui/react/merge-props": MergeProps,
  "@base-ui/react/meter": Meter,
  "@base-ui/react/navigation-menu": NavigationMenu,
  "@base-ui/react/number-field": NumberField,
  "@base-ui/react/popover": Popover,
  "@base-ui/react/preview-card": PreviewCard,
  "@base-ui/react/progress": Progress,
  "@base-ui/react/radio": Radio,
  "@base-ui/react/radio-group": RadioGroup,
  "@base-ui/react/scroll-area": ScrollArea,
  "@base-ui/react/select": Select,
  "@base-ui/react/separator": Separator,
  "@base-ui/react/slider": Slider,
  "@base-ui/react/switch": Switch,
  "@base-ui/react/tabs": Tabs,
  "@base-ui/react/toast": Toast,
  "@base-ui/react/toggle": Toggle,
  "@base-ui/react/toggle-group": ToggleGroup,
  "@base-ui/react/toolbar": Toolbar,
  "@base-ui/react/tooltip": Tooltip,
  "@base-ui/react/use-render": UseRender,
};
