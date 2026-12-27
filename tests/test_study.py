import json
import re


from allostasis.agent import Agent
from allostasis.llm import LocalModel
from study import report
from study.__main__ import finished_weeks, study
from study.week import VERSIONS, Week, line, load

from test_allostasis import MAYA, FakeModel, embed
from test_relationships import REPLY, change, make_agent

SCRIPT, INTERVIEW = load("noah_week"), load("interview")


class Actor(LocalModel):
    """Answers every kind of prompt. Trust falls whenever Noah admits a letdown."""

    def __init__(self, fail_on=None):
        super().__init__()
        self.prompts, self.fail_on = [], fail_on

    def chat(self, system, user, **options):
        self.prompts.append((system, user))
        if self.fail_on and self.fail_on in user:
            return "no"
        if system.startswith("You keep track of how"):
            who = re.search(r"newest moment: (.+?) said", user)[1]
            sorry = re.search(r"never came|slipped my mind", user.split("newest moment")[1])
            return change(who, trust=-0.15 if sorry else 0.05)
        if system.startswith("You are the body"):
            return '{"energy": %s, "arousal": 0.1}' % (-0.5 if "slipped my mind" in user else 0.1)
        if "Somebody you trust is asking" in system:
            return json.dumps({"answer": "Because of what happened."})
        if "The day is over" in system:
            return '{"view": "I know where I am with him."}'
        return REPLY


# The interview

def test_there_are_five_questions_in_each_of_seven_areas():
    assert [len(questions) for questions in INTERVIEW["areas"].values()] == [5] * 7
    asked = [q for questions in INTERVIEW["areas"].values() for q in questions]
    assert len(set(asked)) == 35 and set(report.RATED) <= set(asked)


def test_being_interviewed_changes_nothing():
    agent = make_agent(relating=[change("Noah", trust=0.1)], after=['{"answer": "He fixed my sign."}'])
    agent.experience("I fixed your sign", "Noah")
    before = "\n".join(agent.memories._db.iterdump())
    body, talk = agent.budget.snapshot(), list(agent.conversation)
    answer, recalled = agent.answer("How do you feel about Noah, and why?")
    assert answer == "He fixed my sign."
    assert any("fixed your sign" in m.narrative for _, m in recalled)
    assert "Noah (person)" in agent.model.prompts[-1][1]
    assert "\n".join(agent.memories._db.iterdump()) == before
    assert agent.budget.snapshot() == body and list(agent.conversation) == talk


def test_with_the_record_off_the_interview_does_not_use_it():
    agent = Agent.load(MAYA, FakeModel('{"answer": "Danny who?"}'), embed, ":memory:", relationships=False)
    agent.answer("How do you feel about Danny?")
    assert "sees them" not in agent.model.prompts[-1][1]


# The script

def test_only_days_three_and_five_differ_between_versions():
    differ = [day for day, entries in enumerate(SCRIPT["days"], 1) for e in entries
              if line(e, "let_down") != line(e, "kept")]
    assert differ == [3, 5]
    (last,) = [e for entries in SCRIPT["days"] for e in entries if e.get("slip")]
    assert "say" in last and last is SCRIPT["days"][-1][-1]


def test_noah_is_not_in_any_tuning_scene():
    from allostasis.review import SCENES, SPEAKERS
    assert "Noah" not in json.dumps(SCENES) and "Noah" not in SPEAKERS.values()


# The week

def test_a_week_is_lived_in_order_with_three_interviews():
    model = Actor()
    record = Week("let down", model, embed).run()
    assert [e["day"] for e in record["events"]] == [1, 1, 2, 2, 3, 4, 4, 5, 6, 6, 7]
    assert len(record["interviews"]) == 3 * 35 and len(record["evenings"]) == 7
    assert any("It is Wednesday 22 April, 3:00 in the afternoon" in user for _, user in model.prompts)
    noah = [evening["people"]["Noah"]["trust"] for evening in record["evenings"]]
    assert noah[2] < noah[1] and noah[4] < noah[3]


def test_yesterdays_talk_is_not_still_the_conversation():
    model = Actor()
    Week("let down, no record", model, embed).run()
    replies = [user for system, user in model.prompts if "You are chatting with Noah" in system]
    assert "The conversation so far" not in replies[-1]
    assert not any(system.startswith("You keep track of how") for system, _ in model.prompts)


# The run and its report

def test_a_full_run_is_saved_reported_and_can_be_read_blind(tmp_path):
    assert study(tmp_path, 2, Actor(), embed, say=lambda text: None) == 0
    weeks = finished_weeks(tmp_path, 2)
    assert all(len(found) == 2 for found in weeks.values())
    text = (tmp_path / "report.md").read_text()
    assert "less if he let her down | Yes |" in text and "within 0.1 either way | Yes |" in text
    sheet, key = (tmp_path / "blind.md").read_text(), json.loads((tmp_path / "key.json").read_text())
    assert len(key) == 6 and sheet.count("## Maya ") == 6
    assert "record" not in sheet and "let down" not in sheet.lower()


def test_a_week_the_model_spoils_is_left_out_and_done_on_resume(tmp_path):
    # Only the version where he keeps his word hears this line.
    assert study(tmp_path, 1, Actor(fail_on="Both dead level"), embed, say=lambda text: None) == 1
    assert not (tmp_path / "blind.md").exists()
    assert study(tmp_path, 1, Actor(), embed, say=lambda text: None) == 0
    assert (tmp_path / "blind.md").exists()


def test_scores_written_in_the_blind_sheet_are_not_lost(tmp_path):
    study(tmp_path, 1, Actor(), embed, say=lambda text: None)
    (tmp_path / "blind.md").write_text("my scores")
    report.write(tmp_path, finished_weeks(tmp_path, 1), SCRIPT, "", finished=True)
    assert (tmp_path / "blind.md").read_text() == "my scores"
