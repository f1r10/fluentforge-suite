import {createFileRoute,redirect} from "@tanstack/react-router";
import {supabase} from "@/integrations/supabase/client";
import {getSubjectHome} from "@/lib/subjects.functions";
export const Route=createFileRoute("/subjects")({
  ssr:false,
  beforeLoad:async()=>{
    const {data}=await supabase.auth.getUser();if(!data.user)throw redirect({to:"/"});
    const h=await getSubjectHome();
    throw redirect({to:h.role==="owner"?"/admin":h.legacyAccess?"/student":h.workspaces[0]?.subject==="english"?"/english":"/history"});
  },
  component:()=>null,
});
