import { useState } from 'react';
import {
  Label,
  Button,
  OGDialog,
  OGDialogTitle,
  OGDialogHeader,
  OGDialogTrigger,
  OGDialogContent,
} from '@librechat/client';
import { useLocalize } from '~/hooks';
import List from './List';

export default function Devices() {
  const localize = useLocalize();
  const [open, setOpen] = useState(false);

  return (
    <div className="flex items-center justify-between">
      <Label id="device-sessions-label">{localize('com_ui_device_sessions')}</Label>
      <OGDialog open={open} onOpenChange={setOpen}>
        <OGDialogTrigger asChild>
          <Button variant="outline" aria-labelledby="device-sessions-label">
            {localize('com_ui_manage')}
          </Button>
        </OGDialogTrigger>
        <OGDialogContent
          className="w-11/12 max-w-2xl"
          aria-describedby="device-sessions-description"
        >
          <OGDialogHeader className="space-y-1 pe-8 text-start">
            <OGDialogTitle>{localize('com_ui_device_sessions')}</OGDialogTitle>
            <p id="device-sessions-description" className="text-text-secondary text-sm">
              {localize('com_ui_device_sessions_description')}
            </p>
          </OGDialogHeader>
          {open && <List />}
        </OGDialogContent>
      </OGDialog>
    </div>
  );
}
