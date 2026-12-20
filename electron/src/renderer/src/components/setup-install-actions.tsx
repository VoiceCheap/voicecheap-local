import { HardDriveDownloadIcon, ServerIcon, XIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RemoteBackendSettings } from '@/features/settings/remote-backend-settings';
import { Button } from './ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from './ui/dialog';

export function SetupInstallActions({
  disabled,
  onInstall,
}: {
  disabled: boolean;
  onInstall: () => void;
}) {
  const { t } = useTranslation();
  const trigger = useRef<HTMLButtonElement>(null);
  const [remoteOpen, setRemoteOpen] = useState(false);
  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        className="h-auto min-h-10 max-w-full whitespace-normal text-muted-foreground"
        disabled={disabled}
        onClick={() => setRemoteOpen(true)}
      >
        <ServerIcon aria-hidden="true" data-icon="inline-start" />
        {t('setup.configure_remote')}
      </Button>
      <Button
        size="lg"
        className="h-auto min-h-11 max-w-full rounded-xl px-5 py-2 text-sm font-semibold whitespace-normal"
        disabled={disabled}
        onClick={onInstall}
      >
        <HardDriveDownloadIcon aria-hidden="true" data-icon="inline-start" />
        {t('backend.setup_required')}
      </Button>
      <Dialog open={remoteOpen} onOpenChange={setRemoteOpen}>
        <DialogContent
          finalFocus={trigger}
          showCloseButton={false}
          className="max-h-[85dvh] overflow-y-auto sm:max-w-lg"
        >
          <DialogTitle className="sr-only">{t('settings.remote_backend_title')}</DialogTitle>
          <DialogClose
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="absolute end-3 top-2"
                aria-label={t('common.close')}
              />
            }
          >
            <XIcon aria-hidden="true" />
          </DialogClose>
          <RemoteBackendSettings compact />
        </DialogContent>
      </Dialog>
    </>
  );
}
