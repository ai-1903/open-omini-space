import { Installer } from "@/components/dashboard/store/installer";
import { title } from "@/components/dashboard/store/shared";
export default function Page() {
  return (
    <>
      <h1 className={title}>侧载安装</h1>
      <Installer />
    </>
  );
}
