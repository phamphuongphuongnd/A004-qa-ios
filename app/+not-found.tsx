import { useTranslation } from 'react-i18next';

import { router } from '@/services/router';
import { Button, Empty, Screen } from '@/ui';

export default function NotFound() {
  const { t } = useTranslation();
  return (
    <Screen>
      <Empty icon="search" title={t('notFound.title')}>
        <Button full label={t('notFound.action')} onPress={() => router.dismissTo('/')} />
      </Empty>
    </Screen>
  );
}
