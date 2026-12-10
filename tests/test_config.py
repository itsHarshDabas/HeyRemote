import pytest

from heyremote.config import ACTIONS_TEMPLATE, ConfigError, parse_actions
from heyremote.guard import ip_allowed


def test_template_parses():
    acts = parse_actions(ACTIONS_TEMPLATE)
    assert acts["heyagent-start"].run == ["heyagent", "start"]


@pytest.mark.parametrize("bad", [
    '[[action]]\nid="x"\nrun="heyagent start"',                       # string, not a list
    '[[action]]\nid="X Y"\nrun=["a"]',                                 # bad id
    '[[action]]\nid="x"\nrun=["a","--n={n}"]\n[action.params.n]\ntype="int"',   # partial substitution
    '[[action]]\nid="x"\nrun=["{n}"]\n[action.params.n]\ntype="choice"\noptions=["ls"]',  # program as param
    '[[action]]\nid="x"\nrun=["a","{n}"]\n[action.params.n]\ntype="text"',       # text without pattern
    '[[action]]\nid="x"\nrun=["a","{m}"]',                             # undeclared param
    '[[action]]\nid="x"\nrun=["a"]\n[[action]]\nid="x"\nrun=["b"]',     # duplicate id
])
def test_bad_actions_are_rejected(bad):
    with pytest.raises(ConfigError):
        parse_actions(bad)


def test_param_checks():
    acts = parse_actions('''
[[action]]
id = "v"
run = ["vol", "{level}", "{mode}"]
[action.params.level]
type = "int"
min = 0
max = 100
[action.params.mode]
type = "choice"
options = ["up", "down"]
''')
    a = acts["v"]
    assert a.argv({"level": "5", "mode": "up"}) == ["vol", "5", "up"]
    for bad in ({"level": "101", "mode": "up"}, {"level": "5; rm", "mode": "up"}, {"level": True, "mode": "up"},
                {"level": 1, "mode": "sideways"}, {"level": 1}):
        with pytest.raises(ValueError):
            a.argv(bad)


def test_lan_only():
    assert ip_allowed("192.168.1.20", False)
    assert ip_allowed("10.0.0.3", False)
    assert ip_allowed("127.0.0.1", False)
    assert ip_allowed("::ffff:192.168.1.2", False)
    assert not ip_allowed("8.8.8.8", False)
    assert not ip_allowed("garbage", False)
    assert ip_allowed("8.8.8.8", True)
