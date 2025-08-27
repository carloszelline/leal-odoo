/** @odoo-module **/
import { ConfirmationDialog } from "@web/core/confirmation_dialog/confirmation_dialog";
import { _t } from "@web/core/l10n/translation";
import { CustomerSearchPopup } from "./customer_search_popup";
import { OTPInputPopup } from "./otp_input_popup";
// import { LealPointsChoicePopup } from "./leal_points_choice_popup";

export function isRefund(order) {
    const orderlines = order.get_orderlines();
    const isRefund = orderlines.some(line => line.refunded_orderline_id);
    return isRefund;
}

export async function refundAction(order, env) {
    const orderlines = order.get_orderlines();
    for (const orderline of orderlines) {
        if (orderline.refunded_orderline_id) {
            const originalOrderPayments = await env.services.rpc("/web/dataset/call_kw", {
                model: "leal.redeem.response",
                method: "get_order_from_orderline_id",
                args: [orderline.refunded_orderline_id],
                kwargs: {}
            });

            const originalLealPayment = originalOrderPayments.find(p => p.name.toLowerCase() === 'leal');
            console.log("originalLealPayment: ", originalLealPayment);

            if (originalLealPayment) {
                const lealAmount = originalLealPayment.amount;
                const currentPaymentLines = order.get_paymentlines();
                const currentLealPaymentLine = currentPaymentLines.find(pl => pl.payment_method.name.toLowerCase() === 'leal');

                if (!currentLealPaymentLine || Math.abs(currentLealPaymentLine.get_amount()) !== lealAmount) {
                    env.services.dialog.add(ConfirmationDialog, {
                        title: _t("Error en Devolución Leal"),
                        body: _t(`La devolución debe incluir el método de pago Leal por el mismo valor que la compra original ($${lealAmount.toFixed(2)}). Por favor, revise los métodos de devolución.`),
                        confirmLabel: _t("Entendido"),
                    });
                    return;
                }
            }
            break;
        }
    }
    const originalOrderName = await env.services.rpc("/web/dataset/call_kw", {
        model: "leal.redeem.response",
        method: "get_ticket_code_from_orderline_id",
        args: [orderlines[0].refunded_orderline_id],
        kwargs: {}
    });

    const lealOrder = await env.services.rpc("/web/dataset/call_kw", {
        model: "leal.redeem.response",
        method: "find_order_by_partial_invoice",
        args: [originalOrderName],
        kwargs: {}
    });

    const refund_data = {
        id_comercio: lealOrder[0].id_comercio || "",
        id_sucursal: lealOrder[0].id_sucursal || "",
        uid: lealOrder[0].uid_customer || "",
        id_transaccion: lealOrder[0].id_transaccion || "",
        nota: `Anulación el ${new Date().toISOString()} hecho por ${env.services.user.name}`,
    }

    const resp_refund = await env.services.rpc("/web/dataset/call_kw", {
        model: "leal.api.settings",
        method: "refund_order",
        args: [refund_data],
        kwargs: {},
    });
    if (resp_refund.code !== 100) {
        env.services.dialog.add(ConfirmationDialog, {
            title: _t("Error al Anular Orden"),
            body: _t(`No se pudo anular la orden en Leal. Error: ${resp_refund.message}`),
            confirmLabel: _t("Entendido"),
        });
        //return;
    }
    else {
        env.services.notification.add(
            "Puntos Leal anulados correctamente.",
            { type: 'success' }
        );
    }
}

// @Deprecated: This function is deprecated and should not be used in new code.
export async function refundActionDiscItem(order, env) {
    const orderlines = order.get_orderlines();
    for (const orderline of orderlines) {
        if (orderline.refunded_orderline_id) {
            try {
                const originalOrderName = await env.services.rpc("/web/dataset/call_kw", {
                    model: "leal.redeem.response",
                    method: "get_ticket_code_from_orderline_id",
                    args: [orderline.refunded_orderline_id],
                    kwargs: {}
                });

                if (originalOrderName) {
                    const lealOrder = await env.services.rpc("/web/dataset/call_kw", {
                        model: "leal.redeem.response",
                        method: "find_order_by_partial_invoice",
                        args: [originalOrderName],
                        kwargs: {}
                    });

                    if (lealOrder && lealOrder.length > 0) {
                        const matchingLealOrder = lealOrder.find((lealRecord) => lealRecord.odoo_product_id && lealRecord.odoo_product_id[0] === orderline.product.id);

                        if (matchingLealOrder) {
                            const refund_data = {
                                id_comercio: matchingLealOrder.id_comercio || "",
                                id_sucursal: matchingLealOrder.id_sucursal || "",
                                uid: matchingLealOrder.uid_customer || "",
                                id_transaccion: matchingLealOrder.id_transaccion || "",
                                nota: `Anulación el ${new Date().toISOString()} hecho por ${env.services.user.name}`,
                            }
                            const resp_refund = await env.services.rpc("/web/dataset/call_kw", {
                                model: "leal.api.settings",
                                method: "refund_order",
                                args: [refund_data],
                                kwargs: {},
                            });
                            console.log("Orden anulada: ", resp_refund);
                        }
                    }
                } else {
                    console.log(`No se pudo obtener el nombre de la orden para la línea ${orderline.refunded_orderline_id}`);
                }

            } catch (error) {
                console.error(`Error al buscar información de la línea ${orderline.refunded_orderline_id}:`, error);
            }
        }
    }
}

export async function validateToken(env) {
    // Verificar que el token está activo
    const tokenResult = await env.services.rpc("/web/dataset/call_kw", {
        model: "leal.api.settings",
        method: "get_token_for_frontend",
        args: [],
        kwargs: {}
    });

    if (!tokenResult.success) {
        // Token inválido - mostrar error
        let title = "Token Inválido";
        let message = `Error: ${tokenResult.message}`;

        if (!tokenResult.config_exists) {
            title = "Configuración Faltante";
            message = "No hay configuración de Leal API.\n\nDebe configurar primero:\n• URL de API\n• Usuario y contraseña";
        } else if (!tokenResult.is_authenticated) {
            title = "🔑 Autenticación Requerida";
            message = "La configuración existe pero no está autenticada.\n\n Por favor autentíquese con sus credenciales.";
        }

        message += "\n\n Vaya a:\nConfiguraciones → Técnico → Leal Redeem";

        env.services.dialog.add(ConfirmationDialog, {
            title: _t(title),
            body: _t(message),
            confirmLabel: _t("Entendido"),
        });
        return;
    }
    return tokenResult.token;
}

export async function validateCustomer(env, currentOrder) {
    let customerUID;
    let lealUser;
    const currentPartner = currentOrder.get_partner();
    let customerName = null;

    if (currentPartner) {
        if (!currentPartner.vat || currentPartner.vat.trim() === '') {
            env.services.dialog.add(ConfirmationDialog, {
                title: _t("Documento requerido"),
                body: _t(`El cliente ${currentPartner.name} no tiene documento configurado.\n\nPor favor configure el documento del cliente antes de continuar.`),
                confirmLabel: _t("Entendido"),
            });
            return;
        }
    }


    if (currentPartner && currentPartner.vat) {
        // Cliente ya seleccionado - buscar directamente en Leal con su documento
        const customerSearchResult = await env.services.rpc("/web/dataset/call_kw", {
            model: "leal.api.settings",
            method: "search_customer",
            args: [currentPartner.vat],
            kwargs: {}
        });


        if (customerSearchResult.success && customerSearchResult.data && customerSearchResult.data.length > 0) {
            // FIXME: Se deja el último resultado cuando vienen duplicados
            lealUser = customerSearchResult.data[customerSearchResult.data.length - 1];
            customerUID = lealUser.uid;
            customerName = currentPartner.name;
        } else {
            env.services.dialog.add(ConfirmationDialog, {
                title: _t("Cliente no encontrado en Leal"),
                body: _t(`El cliente ${currentPartner.name} con documento ${currentPartner.vat} no fue encontrado en Leal.`),
                confirmLabel: _t("Entendido"),
            });
            return;
        }
    } else {
        // No hay cliente seleccionado - mostrar popup de búsqueda
        const { confirmed, payload } = await env.services.dialog.add(CustomerSearchPopup, {
            title: _t("Buscar Cliente en Leal"),
            confirmText: _t("Buscar"),
            cancelText: _t("Cancelar")
        });

        if (confirmed && payload.selectedCustomer) {
            const customerData = payload.selectedCustomer;

            // Validar que el documento existe en Odoo POS
            const odooCustomer = await env.services.rpc("/web/dataset/call_kw", {
                model: "res.partner",
                method: "search_read",
                args: [[['vat', '=', customerData.cedula]]],
                kwargs: {
                    fields: ['id', 'name', 'vat'],
                    limit: 1
                }
            });

            if (!odooCustomer || odooCustomer.length === 0) {
                env.services.dialog.add(ConfirmationDialog, {
                    title: _t("Cliente no encontrado"),
                    body: _t(`El cliente con documento ${customerData.cedula} no existe en el sistema Odoo.\n\nPor favor registre al cliente antes de continuar.`),
                    confirmLabel: _t("Entendido"),
                });
                return;
            }

            const posCustomer = env.services.pos.db.get_partner_by_id(odooCustomer[0].id);
            if (posCustomer) {
                currentOrder.set_partner(posCustomer);
            }
            lealUser = customerData;
            customerUID = customerData.uid;
            customerName = customerData.fullname;
            return lealUser;
        } else {
            return;
        }
    }
    return lealUser;
}

export async function calculateAuthValue(env, lealUser) {
    // Calcular el valor de autorización
    const currentOrder = env.services.pos.get_order();
    const totalAmount = currentOrder.get_total_with_tax();

    const valor_por_punto_redencion = await env.services.rpc("/web/dataset/call_kw", {
        model: "leal.user.config",
        method: "search_read",
        args: [[['config_key', '=', 'valor_por_punto_redencion']]],
        kwargs: {}
    })

    const totalAmountLeal = lealUser.puntos_activos * (valor_por_punto_redencion[0].config_value_int);

    //FIXME: quitar return
    return;

    // Mostrar popup para redimir puntos
    const { confirmed, useAll, monto } = await env.services.dialog.add(LealPointsChoicePopup, {
        puntos: lealUser.puntos_activos,
        valorPesos: totalAmountLeal,
        confirmText: _t("Confirmar"),
    });
    if (!confirmed) return;

    // Validar el monto a redimir
    let montoRedimir = monto;
    if (montoRedimir > totalAmount) {
        montoRedimir = totalAmount;
    }
    // Retornar el monto final a redimir
    return montoRedimir;
}

export async function validateIfExistsOTP(env, lealUser, montoRedimir) {
    const currentOrder = env.services.pos.get_order();
    const commerce = await env.services.rpc("/web/dataset/call_kw", {
        model: "leal.user.data",
        method: "search_read",
        args: [[['activo', '=', true]]],
        kwargs: {
            fields: ['uid_cms', 'id_comercio', 'nombre_comercio', 'id_sucursal', 'tiene_otp'],
            limit: 1
        }
    });
    const commerceData = commerce[0] || null;
    if (commerceData) {
        if (commerceData.tiene_otp) {
            // Solicitar OTP si el comercio tiene habilitado
            const data = {
                id_comercio: commerceData.id_comercio,
                // id_sucursal: commerceData.id_sucursal,
                id_externo: String(env.services.pos.config.id),
                uid_cms: commerceData.uid_cms,
                uid: lealUser.uid,
            };

            await env.services.rpc("/web/dataset/call_kw", {
                model: "leal.api.settings",
                method: "send_otp_to_customer",
                args: [data],
                kwargs: {}
            });

            const { confirmed, payload } = await env.services.dialog.add(OTPInputPopup, {
                title: _t("Ingrese OTP"),
                confirmText: _t("Validar"),
                cancelText: _t("Cancelar"),
                commerceData: commerceData
            });

            if (!confirmed || !payload?.inputValue) return;

            const otp = payload?.inputValue;

            if (montoRedimir > 0) {
                // Buscar método de pago Leal por nombre o código (case-insensitive)
                const lealPaymentMethod = env.services.pos.payment_methods.find(
                    (pm) => (pm.name && pm.name.trim().toLowerCase() === 'leal') || (pm.code && pm.code.trim().toLowerCase() === 'leal')
                );
                if (lealPaymentMethod) {
                    // 1. Agregar la línea de pago primero
                    currentOrder.add_paymentline(lealPaymentMethod);
                    const paymentLine = currentOrder.selected_paymentline;

                    // 2. Ahora, usar la línea de pago para establecer los datos y el monto
                    if (paymentLine) {
                        paymentLine.set_leal_redeem_data({
                            uid_customer: lealUser.uid,
                            id_comercio: commerceData.id_comercio,
                            id_sucursal: commerceData.id_sucursal,
                            id_premio: montoRedimir,
                            codigo_premio: "DISC_LEAL",
                            otp_value: otp,
                            redimido: false
                        });
                        paymentLine.set_amount(montoRedimir);
                    }
                } else {
                    // Log de métodos disponibles para depuración
                    console.warn("Métodos de pago disponibles:", env.services.pos.payment_methods.map(pm => ({ name: pm.name, code: pm.code })));
                    env.services.dialog.add(ConfirmationDialog, {
                        title: _t("Método de pago Leal no disponible"),
                        body: _t("No se encontró el método de pago 'Leal' en la configuración del POS.\n\nPor favor verifique la configuración en el punto de venta.\n\nMétodos disponibles: " + env.services.pos.payment_methods.map(pm => pm.name || pm.code).join(", ")),
                        confirmLabel: _t("Entendido"),
                    });
                    return;
                }
            }
            return;
        }
    }
}

export async function renewOtp(env, data_redencion) {

    const commerce = await env.services.rpc("/web/dataset/call_kw", {
        model: "leal.user.data",
        method: "search_read",
        args: [[['activo', '=', true]]],
        kwargs: {
            fields: ['uid_cms', 'id_comercio', 'nombre_comercio', 'id_sucursal', 'tiene_otp'],
            limit: 1
        }
    });
    const commerceData = commerce[0] || null;
    if (commerceData && commerceData.tiene_otp) {
        // Solicitar OTP si el comercio tiene habilitado
        const data = {
            id_comercio: commerceData.id_comercio,
            // id_sucursal: commerceData.id_sucursal,
            id_externo: String(env.services.pos.config.id),
            uid_cms: commerceData.uid_cms,
            uid: data_redencion.uid,
        };

        await env.services.rpc("/web/dataset/call_kw", {
            model: "leal.api.settings",
            method: "send_otp_to_customer",
            args: [data],
            kwargs: {}
        });
    }

    const { confirmed, payload } = await env.services.dialog.add(OTPInputPopup, {
        title: _t("Ingrese OTP"),
        confirmText: _t("Validar"),
        cancelText: _t("Cancelar"),
        commerceData: commerceData
    });

    if (!confirmed || !payload?.inputValue) return;

    data_redencion.OTP = payload?.inputValue;;
    return data_redencion;
}