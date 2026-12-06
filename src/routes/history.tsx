import {createFileRoute,redirect} from "@tanstack/react-router";
import {supabase} from "@/integrations/supabase/client";
import {getSubjectHome} from "@/lib/subjects.functions";
import {SubjectDashboard} from "@/components/app/SubjectDashboard";
export const Route=createFileRoute("/history")({
  ssr:false,
  beforeLoad:async()=>{
    const {data}=await supabase.auth.getUser();if(!data.user)throw redirect({to:"/"});
    const h=await getSubjectHome();
    if(h.role==="owner")throw redirect({to:"/admin"});
    if(h.legacyAccess)throw redirect({to:"/student"});
    if(h.workspaces.length&&!h.workspaces.some(w=>w.subject==="history"))throw redirect({to:"/english"});
    return {userId:data.user.id};
  },
  head:()=>({meta:[{title:"History workspace"},{name:"robots",content:"noindex"}]}),
  component:()=>{const {userId}=Route.useRouteContext();return <SubjectDashboard userId={userId} subject="history"/>;},
});
