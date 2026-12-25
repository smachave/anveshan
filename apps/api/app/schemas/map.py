from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class SourceRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ref: str = Field(description="Document filename/title or web URL")
    quote: Optional[str] = Field(
        default=None, description="Short supporting quote (optional)"
    )


class ChildBranch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(description="Branch title")
    hook: str = Field(description="One-line teaser")
    suggested_questions: list[str] = Field(
        max_length=4, description="Suggested follow-up questions"
    )
    source_refs: list[SourceRef] = Field(
        max_length=5, description="Supporting sources"
    )


class Root(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(description="Root title")
    overview: str = Field(description="Root overview")


class MapPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["initial", "expand"] = Field(description="Patch action")
    target_node_id: Optional[str] = Field(
        description="Target node ID for expand, null for initial"
    )
    root: Optional[Root] = Field(
        description="Root node for initial, null for expand"
    )
    target_explanation: Optional[str] = Field(
        description="Explanation for expand, null for initial"
    )
    key_points: list[str] = Field(max_length=5, description="Key points")
    children: list[ChildBranch] = Field(
        max_length=6, description="Direct children only"
    )
    suggested_questions: list[str] = Field(
        max_length=4, description="Suggested questions"
    )
