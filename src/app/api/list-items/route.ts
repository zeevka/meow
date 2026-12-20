import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse, isPrimaryKeyReplay } from "@/lib/api-errors";
import { runSessionRpc } from "@/lib/custom-auth";

const addSchema = z.object({
  action: z.literal("add"),
  listId: z.string().uuid(),
  itemId: z.string().uuid(),
  name: z.string().min(1),
  sortIndex: z.number(),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const renameSchema = z.object({
  action: z.literal("rename"),
  itemId: z.string().uuid(),
  name: z.string().min(1),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const archiveSchema = z.object({
  action: z.literal("archive"),
  itemId: z.string().uuid(),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const markInCartSchema = z.object({
  action: z.literal("markInCart"),
  itemId: z.string().uuid(),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const restoreSchema = z.object({
  action: z.literal("restore"),
  itemId: z.string().uuid(),
  sortIndex: z.number(),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const deleteSchema = z.object({
  action: z.literal("delete"),
  itemId: z.string().uuid(),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const setCategorySchema = z.object({
  action: z.literal("setCategory"),
  itemId: z.string().uuid(),
  category: z.string().nullable(),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const setTagsSchema = z.object({
  action: z.literal("setTags"),
  itemId: z.string().uuid(),
  tagIds: z.array(z.string().uuid()),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const setAmountSchema = z.object({
  action: z.literal("setAmount"),
  itemId: z.string().uuid(),
  amount: z.number().int().min(0),
  sortIndex: z.number(),
  deviceId: z.string(),
  mutationId: z.string().uuid(),
});

const schema = z.discriminatedUnion("action", [
  addSchema,
  renameSchema,
  archiveSchema,
  markInCartSchema,
  restoreSchema,
  deleteSchema,
  setCategorySchema,
  setTagsSchema,
  setAmountSchema,
]);

export async function POST(request: Request) {
  try {
    const body = schema.parse(await request.json());

    switch (body.action) {
      case "add":
        try {
          return NextResponse.json(
            await runSessionRpc("add_list_item_with_session", {
              p_list_id: body.listId,
              p_item_id: body.itemId,
              p_name: body.name,
              p_sort_index: body.sortIndex,
              p_device_id: body.deviceId,
              p_mutation_id: body.mutationId,
            }),
          );
        } catch (error) {
          // The item id is generated on the device, so a primary-key clash
          // means this exact add already landed and its response was lost
          // on the way back. The retry has nothing left to do.
          if (isPrimaryKeyReplay(error, "list_items_pkey")) {
            return NextResponse.json({ id: body.itemId, replayed: true });
          }
          throw error;
        }
      case "rename":
        return NextResponse.json(
          await runSessionRpc("update_list_item_name_with_session", {
            p_item_id: body.itemId,
            p_name: body.name,
            p_device_id: body.deviceId,
            p_mutation_id: body.mutationId,
          }),
        );
      case "archive":
        return NextResponse.json(
          await runSessionRpc("archive_list_item_with_session", {
            p_item_id: body.itemId,
            p_device_id: body.deviceId,
            p_mutation_id: body.mutationId,
          }),
        );
      case "markInCart":
        return NextResponse.json(
          await runSessionRpc("set_list_item_in_cart_with_session", {
            p_item_id: body.itemId,
            p_device_id: body.deviceId,
            p_mutation_id: body.mutationId,
          }),
        );
      case "restore":
        return NextResponse.json(
          await runSessionRpc("restore_archived_item_with_session", {
            p_item_id: body.itemId,
            p_sort_index: body.sortIndex,
            p_device_id: body.deviceId,
            p_mutation_id: body.mutationId,
          }),
        );
      case "delete":
        return NextResponse.json(
          await runSessionRpc("delete_list_item_with_session", {
            p_item_id: body.itemId,
            p_device_id: body.deviceId,
            p_mutation_id: body.mutationId,
          }),
        );
      case "setCategory":
        return NextResponse.json(
          await runSessionRpc("update_list_item_category_with_session", {
            p_item_id: body.itemId,
            p_category: body.category,
            p_custom_label: null,
            p_device_id: body.deviceId,
            p_mutation_id: body.mutationId,
          }),
        );
      case "setTags":
        return NextResponse.json(
          await runSessionRpc("set_list_item_tags_with_session", {
            p_item_id: body.itemId,
            p_tag_ids: body.tagIds,
            p_device_id: body.deviceId,
            p_mutation_id: body.mutationId,
          }),
        );
      case "setAmount":
        return NextResponse.json(
          await runSessionRpc("set_list_item_amount_with_session", {
            p_item_id: body.itemId,
            p_amount: body.amount,
            p_sort_index: body.sortIndex,
            p_device_id: body.deviceId,
            p_mutation_id: body.mutationId,
          }),
        );
    }
  } catch (error) {
    return errorResponse(error, "Unable to update item");
  }
}
