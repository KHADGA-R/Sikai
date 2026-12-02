package com.sikai;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.springframework.stereotype.Service;

@Service
public class WeeklyPlanInsights {
    private final Db db;
    private final ObjectMapper json;
    private final MathActivityLibrary math;

    public WeeklyPlanInsights(Db db, ObjectMapper json, MathActivityLibrary math) {
        this.db=db;
        this.json=json;
        this.math=math;
    }

    record Prompt(String label, int missed, int attempted) {
        Prompt count(boolean correct) { return new Prompt(label,missed+(correct?0:1),attempted+1); }
    }
    record Summary(String title, Integer round, long startedAt, List<Prompt> prompts) {}

    Object summarize(Map<String,Object> week) throws Exception {
        String id=(String)week.get("id");
        List<Summary> summaries=new ArrayList<>();
        if (week.get("lessonId")!=null) {
            var attempts=db.list("""
                SELECT question_results FROM (
                    SELECT question_results, ROW_NUMBER() OVER(PARTITION BY user_id ORDER BY submitted_at DESC,id DESC) AS attempt_rank
                    FROM lesson_quiz_attempt WHERE lesson_id=? AND question_results IS NOT NULL
                ) latest WHERE attempt_rank=1
                """,week.get("lessonId"));
            Map<String,Prompt> prompts=new LinkedHashMap<>();
            for (var attempt : attempts) {
                List<LessonQuizController.QuestionResult> answers=json.readValue((String)attempt.get("question_results"),new TypeReference<>() {});
                for (int i=0;i<answers.size();i++) {
                    var answer=answers.get(i);
                    count(prompts,i+":"+answer.prompt(),answer.prompt(),answer.correct());
                }
            }
            if (!prompts.isEmpty()) summaries.add(new Summary((String)week.get("lessonTitle"),null,0,sorted(prompts)));
        }
        for (var activity : db.list("""
            SELECT a.id,a.title,a.activity_definition FROM course_week_assignment wa JOIN course_assignment a ON a.id=wa.assignment_id
            WHERE wa.week_id=? AND a.activity_definition IS NOT NULL ORDER BY a.title,a.id
            """,id)) {
            var definition=json.readValue((String)activity.get("activity_definition"),AssignmentActivityController.Definition.class);
            var prompts=activityPrompts((String)activity.get("id"),definition);
            if (!prompts.isEmpty()) summaries.add(new Summary((String)activity.get("title"),null,0,prompts));
        }
        if (week.get("slotId")!=null) {
            var runs=db.list("""
                SELECT r.id,r.template_id,r.started_at,a.title,a.activity_definition,
                       ROW_NUMBER() OVER(PARTITION BY r.assignment_id,r.template_id ORDER BY r.started_at,r.id) AS round
                FROM live_activity_run r LEFT JOIN course_assignment a ON a.id=r.assignment_id
                WHERE r.slot_id=? ORDER BY r.started_at,r.id
                """,week.get("slotId"));
            for (var run : runs) {
                var template=run.get("template_id") instanceof String key ? math.get(key) : null;
                var definition=template!=null ? template.activity() :
                    json.readValue((String)run.get("activity_definition"),AssignmentActivityController.Definition.class);
                var prompts=activityPrompts((String)run.get("id"),definition);
                if (!prompts.isEmpty()) summaries.add(new Summary(template!=null?template.title():(String)run.get("title"),
                    ((Number)run.get("round")).intValue(),((Number)run.get("started_at")).longValue(),prompts));
            }
        }
        var tags=db.list("""
            SELECT MIN(s.mistake_tag) AS label,COUNT(*) AS count
            FROM course_week_assignment wa JOIN assignment_submission s ON s.assignment_id=wa.assignment_id
            WHERE wa.week_id=? AND s.mistake_tag IS NOT NULL GROUP BY LOWER(s.mistake_tag)
            ORDER BY COUNT(*) DESC,MIN(s.mistake_tag)
            """,id);
        return Map.of("summaries",summaries,"tags",tags);
    }

    private List<Prompt> activityPrompts(String scope, AssignmentActivityController.Definition definition) throws Exception {
        Map<String,Prompt> prompts=new LinkedHashMap<>();
        for (var attempt : db.list("SELECT placements FROM activity_attempt WHERE scope_id=? AND finished_at IS NOT NULL",scope)) {
            List<ActivityAttemptController.Placement> placements=json.readValue((String)attempt.get("placements"),new TypeReference<>() {});
            for (var card : ActivityAttemptController.review(definition,placements)) {
                count(prompts,Integer.toString(card.cardId()),card.cardLabel(),card.correct());
            }
        }
        return sorted(prompts);
    }

    private static void count(Map<String,Prompt> prompts,String key,String label,boolean correct) {
        prompts.compute(key,(ignored,prior) -> (prior==null?new Prompt(label,0,0):prior).count(correct));
    }

    private static List<Prompt> sorted(Map<String,Prompt> prompts) {
        return prompts.values().stream().sorted(Comparator.comparingInt(Prompt::missed).reversed().thenComparing(Prompt::label)).toList();
    }
}
