import type { Metadata } from "next";

import { EssayTopicManager } from "@/components/dashboard/essay-topic-manager";
import { countEssaysByTopic, listEssayTopics } from "@/lib/services/essays";

export const metadata: Metadata = { title: "随笔专题" };

/**
 * 专题的管理界面。
 *
 * 两处取数并发：专题列表与「每个专题下有几篇」互不依赖，而后者是一次 `group by`
 * 而不是每个专题查一次（专题变多之后那就是 N+1）。
 *
 * `counts` 在这里从 `Map` 转成普通对象再交给客户端组件 —— `Map` 本身能过 RSC 边界，
 * 但这个组件只做「按 id 取一个数字」这一件事，一个对象字面量在两端都更好读，也不必让
 * 读代码的人先去确认那条序列化规则。
 */
export default async function EssayTopicsPage() {
  const [topics, counts] = await Promise.all([
    listEssayTopics(),
    countEssaysByTopic(),
  ]);

  return (
    <EssayTopicManager topics={topics} counts={Object.fromEntries(counts)} />
  );
}
