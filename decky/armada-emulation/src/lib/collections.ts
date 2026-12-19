// Steam's library collections, through the client's collectionStore.

import { t } from "../i18n";

const steam = () => window as unknown as { collectionStore?: any; appStore?: any };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function addToCollection(name: string, appid: number): Promise<void> {
  const { collectionStore, appStore } = steam();
  if (!collectionStore || !appStore) throw new Error(t("collections.unavailable"));

  // A shortcut added a moment ago can take a little while to get an overview.
  let overview = appStore.GetAppOverviewByAppID(appid);
  for (let attempt = 0; !overview && attempt < 20; attempt++) {
    await sleep(100);
    overview = appStore.GetAppOverviewByAppID(appid);
  }
  if (!overview) throw new Error(t("collections.notInLibrary", { appid }));

  const existing = collectionStore.GetUserCollectionsByName?.(name)?.[0]
    ?? collectionStore.userCollections?.find((collection: any) => collection.displayName === name);
  if (!existing) {
    await collectionStore.NewUnsavedCollection(name, undefined, [overview]).Save();
    return;
  }
  if (existing.apps?.has?.(appid)) return;
  existing.AsDragDropCollection().AddApps([overview]);
  await existing.Save();
}
